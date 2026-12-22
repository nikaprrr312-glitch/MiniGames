-- ============================================================================
-- Платежи. КОМПЛАЕНС: balance = Stars (игры), balance_usdt = крипто-кошелёк
-- (только ввод/вывод, в играх НЕ участвует). Игровые функции тратят лишь balance.
-- ============================================================================

-- Отдельный USDT-баланс (не игровой)
alter table public.profiles add column if not exists balance_usdt numeric(18,6) not null default 0;
alter table public.profiles drop constraint if exists profiles_balance_usdt_nonneg;
alter table public.profiles add constraint profiles_balance_usdt_nonneg check (balance_usdt >= 0);

-- Интенты пополнения: создаются ДО поступления денег (Stars — до invoice, USDT — до перевода)
create table if not exists public.payment_intents (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete restrict,
  currency   text not null check (currency in ('stars','usdt')),
  amount     numeric(18,6) not null check (amount > 0),
  status     text not null default 'created'
             check (status in ('created','paid','detected','expired','cancelled')),
  memo       text,                       -- USDT: уникальный комментарий для матчинга перевода
  tx_hash    text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 minutes'
);
create index if not exists idx_intents_user on public.payment_intents (user_id, created_at desc);
-- Один memo = один интент: защита от двойного зачисления одного перевода
create unique index if not exists uq_intents_memo on public.payment_intents (memo) where memo is not null;

alter table public.payment_intents enable row level security;
revoke all on public.payment_intents from anon, authenticated;
grant select on public.payment_intents to authenticated;
drop policy if exists intents_select_own on public.payment_intents;
create policy intents_select_own on public.payment_intents
  for select to authenticated
  using (user_id = public.current_profile_id());

-- Метаданные платежей в существующих transactions (external_id уже UNIQUE из этапа 3)
alter table public.transactions add column if not exists memo text;
alter table public.transactions add column if not exists meta jsonb not null default '{}'::jsonb;

-- ----------------------------------------------------------------------------
-- Cron-наблюдатель TON: каждые 20 с вызывает ton-watch (бесплатный TON Center,
-- лимит без ключа 1 req/s — 20 с с запасом). Vault-секреты project_url /
-- service_role_key создаются один раз (см. инструкцию, этап 5).
-- ----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron')
     and exists (select 1 from pg_extension where extname = 'pg_net') then
    if exists (select 1 from cron.job where jobname = 'ton-watch') then
      perform cron.unschedule('ton-watch');
    end if;
    perform cron.schedule('ton-watch', '20 seconds', $job$
      select net.http_post(
        url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
               || '/functions/v1/ton-watch',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')
        ),
        body := '{}'::jsonb,
        timeout_milliseconds := 15000
      );
    $job$);
  end if;
end $$;