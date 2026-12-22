-- Игровой профиль. Telegram-пользователей нет в auth.users, поэтому личность
-- определяет claim telegram_id в кастомном JWT (подписан JWT-секретом проекта,
-- клиент подделать его не может). Политики строятся на этом claim, а не на auth.uid().

create table public.profiles (
  id          uuid primary key default gen_random_uuid(),
  telegram_id bigint unique not null,
  nickname    text unique,
  balance     numeric default 0,
  created_at  timestamptz default now(),

  -- серверная валидация формата ника (клиентская проверка обходится через DevTools)
  constraint nickname_format check (nickname ~ '^[A-Za-z0-9_]{3,16}$'),
  -- баланс не может уйти в минус
  constraint balance_non_negative check (balance >= 0)
);

alter table public.profiles enable row level security;

-- SELECT: только своя строка. Если claim отсутствует (обычный anon-ключ),
-- приведение даёт NULL → политика не пропускает ничего.
create policy "select_own_profile" on public.profiles
  for select to authenticated
  using (telegram_id = (auth.jwt() ->> 'telegram_id')::bigint);

-- INSERT: можно создать профиль только со своим telegram_id из JWT.
create policy "insert_own_profile" on public.profiles
  for insert to authenticated
  with check (telegram_id = (auth.jwt() ->> 'telegram_id')::bigint);

-- UPDATE: только своя строка; WITH CHECK запрещает «пересадить» строку на чужой telegram_id.
create policy "update_own_profile" on public.profiles
  for update to authenticated
  using  (telegram_id = (auth.jwt() ->> 'telegram_id')::bigint)
  with check (telegram_id = (auth.jwt() ->> 'telegram_id')::bigint);

-- DELETE-политики нет → удаление запрещено всем, кроме service_role.

-- Игровая экономика: клиент не может менять баланс напрямую.
-- Столбцовый GRANT оставляет клиенту только nickname; баланс меняет сервер
-- (service_role обходит RLS).
revoke update on public.profiles from anon, authenticated;
grant select, insert on public.profiles to authenticated;
grant update (nickname) on public.profiles to authenticated;