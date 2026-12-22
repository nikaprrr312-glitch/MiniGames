-- ============================================================================
-- Миграция: игровая схема Telegram Mini App (games / sessions / bets / money)
-- Идемпотентна: повторный запуск безопасен (IF NOT EXISTS / DROP+CREATE / OR REPLACE).
--
-- КОНТРАКТ ИДЕНТИЧНОСТИ (важно для auth Edge Function из этапа 2):
--   * Пользовательские политики работают на подписанном claim telegram_id
--     (current_telegram_id()) — как в этапе 2.
--   * is_admin() проверяет по auth.uid() (= claim sub), как требует ТЗ.
--     Поэтому auth-функция должна выдавать sub = profiles.id существующего

-- ----------------------------------------------------------------------------
-- 2. Таблицы (profiles уже существует из этапа 2 — не трогаем структуру)
-- ----------------------------------------------------------------------------

-- Справочник игр, управляется из админки
CREATE TABLE IF NOT EXISTS public.games (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9_]{2,32}$'),
  title       text NOT NULL,
  mode        text NOT NULL CHECK (mode IN ('multi','solo','duo','gamble')),
  is_enabled  boolean NOT NULL DEFAULT true,
  config      jsonb NOT NULL DEFAULT '{}'::jsonb, -- min_bet, max_bet, commission и т.п.
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Игровые сессии. player2_id NULL для соло; RESTRICT на profiles —
-- финансовую историю нельзя осиротить удалением игрока.
CREATE TABLE IF NOT EXISTS public.game_sessions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id       uuid NOT NULL REFERENCES public.games(id)    ON DELETE RESTRICT,
  mode          text NOT NULL CHECK (mode IN ('multi','solo','duo','gamble')),
  status        text NOT NULL DEFAULT 'waiting'
                CHECK (status IN ('waiting','active','finished','cancelled')),
  player1_id    uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  player2_id    uuid REFERENCES public.profiles(id)          ON DELETE RESTRICT,
  bet_amount    numeric(18,6) NOT NULL CHECK (bet_amount > 0), -- 6 знаков — точность USDT
  bet_currency  text NOT NULL CHECK (bet_currency IN ('stars','usdt')),
  result        jsonb,
  created_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz,
  CONSTRAINT sessions_players_distinct CHECK (player2_id IS NULL OR player2_id <> player1_id),
  CONSTRAINT sessions_finished_has_ts  CHECK (status <> 'finished' OR finished_at IS NOT NULL)
);

-- Ставки. UNIQUE(session_id, user_id): одна ставка на игрока в сессии;
-- его индекс покрывает и требуемый индекс по session_id (leading column).
-- RESTRICT на сессию: ставки — финансовая история, каскадное удаление запрещено.
CREATE TABLE IF NOT EXISTS public.bets (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id  uuid NOT NULL REFERENCES public.game_sessions(id) ON DELETE RESTRICT,
  user_id     uuid NOT NULL REFERENCES public.profiles(id)      ON DELETE RESTRICT,
  amount      numeric(18,6) NOT NULL CHECK (amount > 0),
  currency    text NOT NULL CHECK (currency IN ('stars','usdt')),
  odds        numeric(10,4) NOT NULL DEFAULT 1 CHECK (odds > 0),
  payout      numeric(18,6) NOT NULL DEFAULT 0 CHECK (payout >= 0),
  status      text NOT NULL DEFAULT 'pending'
              CHECK (status IN ('pending','won','lost','refunded')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_bets_session_user UNIQUE (session_id, user_id)
);

-- Финансовые операции. amount знаковый: deposit/win/refund > 0, withdraw/bet < 0,
-- admin_adjust — в любую сторону (поэтому CHECK amount <> 0, а не > 0).
CREATE TABLE IF NOT EXISTS public.transactions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  type          text NOT NULL CHECK (type IN ('deposit','withdraw','bet','win','refund','admin_adjust')),
  amount        numeric(18,6) NOT NULL CHECK (amount <> 0),
  currency      text NOT NULL CHECK (currency IN ('stars','usdt')),
  status        text NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending','completed','rejected')),
  external_id   text,          -- id платежа Stars / хеш TON-транзакции
  session_id    uuid REFERENCES public.game_sessions(id) ON DELETE SET NULL, -- аудит: связь с игрой (NULL для deposit/withdraw)
  created_at    timestamptz NOT NULL DEFAULT now(),
  processed_at  timestamptz
);

-- Админы. FK на profiles.telegram_id: админ обязан быть зарегистрированным игроком.
-- Первый админ добавляется вручную через SQL/Dashboard (service_role обходит RLS):
--   INSERT INTO public.admin_users (telegram_id) VALUES (123456789);
CREATE TABLE IF NOT EXISTS public.admin_users (
  telegram_id bigint PRIMARY KEY REFERENCES public.profiles(telegram_id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 3. Хелперы для политик (после таблиц: SQL-тела валидируются при создании)
-- ----------------------------------------------------------------------------

-- ----------------------------------------------------------------------------
-- 3. Хелперы для политик (после таблиц: SQL-тела валидируются при создании)
-- ----------------------------------------------------------------------------

-- UUID профиля текущего пользователя. SECURITY DEFINER: чтение profiles не
-- должно зависеть от её собственных политик (иначе возможна рекурсия политик).
CREATE OR REPLACE FUNCTION public.current_profile_id()
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id FROM public.profiles WHERE telegram_id = public.current_telegram_id();
$$;

-- Проверка админа по auth.uid() (ТЗ): sub JWT = profiles.id → telegram_id → admin_users.
-- SECURITY DEFINER обязателен: обходит RLS admin_users/profiles и разрывает
-- рекурсию (политика profiles вызывает is_admin(), которая читает profiles).
-- search_path зафиксирован против подмены объектов.
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.admin_users a
    JOIN public.profiles p ON p.telegram_id = a.telegram_id
    WHERE p.id = auth.uid()
  );
$$;

-- ----------------------------------------------------------------------------
-- 4. Индексы (telegram_id в profiles уже покрыт UNIQUE-ограничением этапа 2)
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_sessions_player1_created ON public.game_sessions (player1_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sessions_player2_created ON public.game_sessions (player2_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sessions_game_id         ON public.game_sessions (game_id);
CREATE INDEX IF NOT EXISTS idx_sessions_created_at      ON public.game_sessions (created_at DESC);
-- Частичный индекс для матчмейкинга 1vs1: поиск открытых лобби по игре/валюте/ставке
-- Частичный индекс для матчмейкинга 1vs1: поиск открытых лобби по игре/валюте/ставке
CREATE INDEX IF NOT EXISTS idx_sessions_waiting         ON public.game_sessions (game_id, bet_currency, bet_amount)
  WHERE status = 'waiting';

CREATE INDEX IF NOT EXISTS idx_bets_user_created    ON public.bets (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bets_created_at      ON public.bets (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_tx_user_created      ON public.transactions (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tx_created_at        ON public.transactions (created_at DESC);
-- Идемпотентность платёжных вебхуков: один external_id — одна транзакция
CREATE UNIQUE INDEX IF NOT EXISTS uq_tx_external_id ON public.transactions (external_id)
  WHERE external_id IS NOT NULL;
-- Частичный индекс для матчмейкинга 1vs1: поиск открытых лобби по игре/валюте/ставке

-- ----------------------------------------------------------------------------
-- 5. Права: клиенту — только чтение истории; запись денег — service_role.
--    (GRANT без RLS-политики всё равно ничего не даст, но явный REVOKE —
--    защита на случай ошибочно добавленной политики в будущем.)
-- ----------------------------------------------------------------------------
REVOKE ALL ON public.game_sessions, public.bets, public.transactions, public.admin_users FROM anon, authenticated;
GRANT SELECT ON public.game_sessions, public.bets, public.transactions, public.admin_users TO authenticated;

REVOKE INSERT, UPDATE, DELETE ON public.games FROM anon;
GRANT SELECT ON public.games TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.games TO authenticated; -- реально пропустит только is_admin()

-- profiles: гранты этапа 2 не меняем (update только nickname).
-- Админский admin_adjust баланса выполняется серверной функцией (service_role),
-- поэтому столбцовый запрет на balance не мешает админке.

-- ----------------------------------------------------------------------------
-- 6. RLS + политики (DROP+CREATE — идемпотентно; имена политик этапа 2 переиспользуем)
-- ----------------------------------------------------------------------------
ALTER TABLE public.games         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.game_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bets          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_users   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles      ENABLE ROW LEVEL SECURITY;

-- profiles: своя строка ИЛИ админ. is_admin() — SECURITY DEFINER, рекурсии нет.
DROP POLICY IF EXISTS select_own_profile ON public.profiles;
CREATE POLICY select_own_profile ON public.profiles
  FOR SELECT TO authenticated
  USING (telegram_id = public.current_telegram_id() OR public.is_admin());

-- Создание профиля: только со своим telegram_id (профиля ещё нет — sub случайный,
-- поэтому здесь claim, а не auth.uid()).
DROP POLICY IF EXISTS insert_own_profile ON public.profiles;
CREATE POLICY insert_own_profile ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK (telegram_id = public.current_telegram_id());

-- WITH CHECK дублирует USING: запрещает «пересадить» строку на чужой telegram_id
-- при UPDATE. Админу можно всё (по строкам; по столбцам действует GRANT).
DROP POLICY IF EXISTS update_own_profile ON public.profiles;
CREATE POLICY update_own_profile ON public.profiles
  FOR UPDATE TO authenticated
  USING      (telegram_id = public.current_telegram_id() OR public.is_admin())
  WITH CHECK (telegram_id = public.current_telegram_id() OR public.is_admin());

-- games: читают все (включая anon); фильтрацию is_enabled делает клиент/бэкенд.
DROP POLICY IF EXISTS games_read_all ON public.games;
CREATE POLICY games_read_all ON public.games
  FOR SELECT TO anon, authenticated
  USING (true);

-- Менять справочник — только админ. FOR ALL покрывает insert/update/delete
-- (пермиссивные политики складываются через OR, чтению games_read_all не мешает).
DROP POLICY IF EXISTS games_admin_write ON public.games;
CREATE POLICY games_admin_write ON public.games
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ----------------------------------------------------------------------------
-- 7. updated_at для games (админка редактирует config)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_games_updated_at ON public.games;
CREATE TRIGGER trg_games_updated_at
  BEFORE UPDATE ON public.games
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- ----------------------------------------------------------------------------
-- 8. Идемпотентный сид справочника игр (mode — основной режим, меняется в админке)
-- ----------------------------------------------------------------------------
INSERT INTO public.games (slug, title, mode, config) VALUES
  ('dice',  'Кости',        'multi',  '{"min_bet": 1, "max_bet": 1000, "commission": 0.05}'::jsonb),
  ('coin',  'Монетка',      'duo',    '{"min_bet": 1, "max_bet": 500,  "commission": 0.05}'::jsonb),
  ('mines', 'Мины',         'solo',   '{"min_bet": 1, "max_bet": 500,  "mines_count": 3, "commission": 0.05}'::jsonb),
  ('guess', 'Угадай число', 'gamble', '{"min_bet": 1, "max_bet": 1000, "range": [1, 100], "commission": 0.05}'::jsonb)
ON CONFLICT (slug) DO NOTHING;
  WITH CHECK (public.is_admin());

-- game_sessions: игрок видит сессии, где он player1 ИЛИ player2; админ — все.
-- Политик insert/update нет намеренно: жизненный цикл сессии — только сервер.
DROP POLICY IF EXISTS sessions_select_own_or_admin ON public.game_sessions;
CREATE POLICY sessions_select_own_or_admin ON public.game_sessions
  FOR SELECT TO authenticated
  USING (
    player1_id = public.current_profile_id()
    OR player2_id = public.current_profile_id()
    OR public.is_admin()
  );

-- bets / transactions: только свои строки; админ — все. Запись — service_role.
DROP POLICY IF EXISTS bets_select_own_or_admin ON public.bets;
CREATE POLICY bets_select_own_or_admin ON public.bets
  FOR SELECT TO authenticated
  USING (user_id = public.current_profile_id() OR public.is_admin());

DROP POLICY IF EXISTS tx_select_own_or_admin ON public.transactions;
CREATE POLICY tx_select_own_or_admin ON public.transactions
  FOR SELECT TO authenticated
  USING (user_id = public.current_profile_id() OR public.is_admin());

-- admin_users: список админов не публичен — читать может только админ.
-- Запись политик не имеет: назначение админов через service_role/Dashboard.
DROP POLICY IF EXISTS admin_users_select_admin ON public.admin_users;
CREATE POLICY admin_users_select_admin ON public.admin_users
  FOR SELECT TO authenticated
  USING (public.is_admin());

-- ----------------------------------------------------------------------------
-- 7. updated_at для games (админка редактирует config)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_games_updated_at ON public.games;
CREATE TRIGGER trg_games_updated_at
  BEFORE UPDATE ON public.games
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- ----------------------------------------------------------------------------
-- 8. Идемпотентный сид справочника игр (mode — основной режим, меняется в админке)
-- ----------------------------------------------------------------------------
INSERT INTO public.games (slug, title, mode, config) VALUES
  ('dice',  'Кости',        'multi',  '{"min_bet": 1, "max_bet": 1000, "commission": 0.05}'::jsonb),
  ('coin',  'Монетка',      'duo',    '{"min_bet": 1, "max_bet": 500,  "commission": 0.05}'::jsonb),
  ('mines', 'Мины',         'solo',   '{"min_bet": 1, "max_bet": 500,  "mines_count": 3, "commission": 0.05}'::jsonb),
  ('guess', 'Угадай число', 'gamble', '{"min_bet": 1, "max_bet": 1000, "range": [1, 100], "commission": 0.05}'::jsonb)
ON CONFLICT (slug) DO NOTHING;