-- ---------- 1. CRITICAL FIX: профили создаются только с нулевым балансом ----------
-- Было: grant insert (все столбцы) → клиент передавал balance в теле INSERT.
revoke insert on public.profiles from anon, authenticated;
grant insert (telegram_id, nickname) on public.profiles to authenticated;

-- Явный запрет на запись денежных столбцов (баланс меняют только Edge Functions)
-- ---------- 2. Журнал безопасности ----------
create table if not exists public.security_logs (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid references public.profiles(id) on delete set null,
  telegram_id bigint,                    -- известен даже когда профиля ещё нет
  action      text not null,
  ip          inet,
-- ---------- 3. Idempotency keys ----------
create table if not exists public.idempotency_keys (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles(id) on delete cascade,
  scope        text not null,                 -- place-bet | find-match | withdraw
  key          text not null,                 -- UUID от клиента
  request_hash text not null,                 -- SHA-256 полезной нагрузки
-- ---------- 4. Rate limiting (счётчик в БД — работает между изолятами serverless) ----------
create table if not exists public.rate_limits (
  key          text primary key,
  hits         integer not null default 0,
  window_start timestamptz not null default now(),
  expires_at   timestamptz not null
);
create index if not exists idx_rate_expires on public.rate_limits (expires_at);
alter table public.rate_limits enable row level security;
revoke all on public.rate_limits from anon, authenticated;

-- ---------- 5. Переподтверждение RLS: чужие ставки/транзакции читать нельзя ----------
alter table public.bets          enable row level security;
alter table public.transactions  enable row level security;
alter table public.game_sessions enable row level security;
revoke all on public.bets, public.transactions, public.game_sessions from anon, authenticated;
grant select on public.bets, public.transactions, public.game_sessions to authenticated;

drop policy if exists bets_select_own_or_admin on public.bets;
create policy bets_select_own_or_admin on public.bets
  for select to authenticated
  using (user_id = public.current_profile_id() or public.is_admin());

-- ---------- 6. Уборка мусора и retention журнала ----------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron')
     and exists (select 1 from pg_extension where extname = 'pg_net') then
    if exists (select 1 from cron.job where jobname = 'security-cleanup') then
      perform cron.unschedule('security-cleanup');
    end if;
    perform cron.schedule('security-cleanup', '0 3 * * *', $job$
      delete from public.rate_limits where expires_at < now();
      delete from public.idempotency_keys where expires_at < now();
      delete from public.security_logs where created_at < now() - interval '90 days';
    $job$);
  end if;
end $$;
drop policy if exists tx_select_own_or_admin on public.transactions;
create policy tx_select_own_or_admin on public.transactions
  for select to authenticated
  using (user_id = public.current_profile_id() or public.is_admin());

drop policy if exists sessions_select_own_or_admin on public.game_sessions;
create policy sessions_select_own_or_admin on public.game_sessions
  for select to authenticated
  using (
    player1_id = public.current_profile_id()
    OR player2_id = public.current_profile_id()
    OR public.is_admin()
  );
-- Атомарный инкремент окна: INSERT ... ON CONFLICT под строковой блокировкой.
create or replace function public.hit_rate_limit(p_key text, p_limit integer, p_window_seconds integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_now timestamptz := clock_timestamp(); v_row public.rate_limits;
begin
  insert into public.rate_limits as r (key, hits, window_start, expires_at)
  values (p_key, 1, v_now, v_now + make_interval(secs => p_window_seconds))
  on conflict (key) do update set
    hits         = case when r.expires_at <= v_now then 1 else r.hits + 1 end,
    window_start = case when r.expires_at <= v_now then v_now else r.window_start end,
    expires_at   = case when r.expires_at <= v_now
                        then v_now + make_interval(secs => p_window_seconds)
                        else r.expires_at end
  returning * into v_row;

  return jsonb_build_object(
    'allowed', v_row.hits <= p_limit,
    'hits', v_row.hits,
    'retry_after', greatest(1, ceil(extract(epoch from (v_row.expires_at - v_now)))::int)
  );
end $$;

-- Клиент не должен ни читать, ни сбрасывать счётчики
revoke all on function public.hit_rate_limit(text, integer, integer) from public, anon, authenticated;
  status       text not null default 'in_progress' check (status in ('in_progress','done')),
  response     jsonb,                         -- сохранённый ответ для безопасного повтора
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null default now() + interval '24 hours',
  constraint uq_idem unique (user_id, scope, key)
);
create index if not exists idx_idem_expires on public.idempotency_keys (expires_at);
alter table public.idempotency_keys enable row level security;
revoke all on public.idempotency_keys from anon, authenticated;
  details     jsonb not null default '{}'::jsonb,  -- БЕЗ токенов, initData и секретов
  created_at  timestamptz not null default now()
);
create index if not exists idx_seclogs_created on public.security_logs (created_at desc);
create index if not exists idx_seclogs_user    on public.security_logs (user_id, created_at desc);
create index if not exists idx_seclogs_action  on public.security_logs (action, created_at desc);
revoke update (balance, balance_usdt) on public.profiles from anon, authenticated;
grant update (nickname) on public.profiles to authenticated;