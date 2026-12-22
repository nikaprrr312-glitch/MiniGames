-- ============================================================================
-- Админка: SECURITY DEFINER RPC (внутри каждого — проверка is_admin()),
-- таблицы рассылок, cron-продолжение рассылки. Идемпотентно.
--
-- Зачем definer, а не прямой UPDATE: у роли authenticated отозван GRANT на
-- profiles.balance и на запись transactions (этапы 3–6). Иначе обычные игроки
-- смогли бы менять себе баланс. Definer-функция проверяет is_admin() и делает
-- изменение + запись транзакции атомарно.
-- ============================================================================

create table if not exists public.broadcasts (
  id          uuid primary key default gen_random_uuid(),
  message     text not null check (char_length(message) between 1 and 4096),
  segment     jsonb not null default '{"type":"all"}'::jsonb,
  status      text not null default 'pending' check (status in ('pending','sending','done','failed')),
  total       integer not null default 0,
  sent        integer not null default 0,
  failed      integer not null default 0,
  created_by  bigint,
  created_at  timestamptz not null default now(),
  finished_at timestamptz
);

create table if not exists public.broadcast_recipients (
  id           uuid primary key default gen_random_uuid(),
  broadcast_id uuid not null references public.broadcasts(id) on delete cascade,
  telegram_id  bigint not null,
  status       text not null default 'pending' check (status in ('pending','sent','failed','blocked')),
  error        text,
  processed_at timestamptz,
  constraint uq_recipient unique (broadcast_id, telegram_id)
);
create index if not exists idx_recipients_pending on public.broadcast_recipients (broadcast_id, status);

alter table public.broadcasts enable row level security;
alter table public.broadcast_recipients enable row level security;
revoke all on public.broadcasts, public.broadcast_recipients from anon, authenticated;
grant select on public.broadcasts, public.broadcast_recipients to authenticated;

drop policy if exists broadcasts_admin_read on public.broadcasts;
create policy broadcasts_admin_read on public.broadcasts for select to authenticated using (public.is_admin());
drop policy if exists recipients_admin_read on public.broadcast_recipients;
create policy recipients_admin_read on public.broadcast_recipients for select to authenticated using (public.is_admin());

-- ---------- Кто я (для guard на клиенте) ----------
create or replace function public.admin_me()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'is_admin', public.is_admin(),
    'telegram_id', (select telegram_id from public.profiles where id = auth.uid()),
    'nickname', (select nickname from public.profiles where id = auth.uid())
  );
$$;

-- ---------- Статистика ----------
create or replace function public.admin_stats()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object(
    'players', (select count(*) from public.profiles),
    'active_sessions', (select count(*) from public.game_sessions where status = 'active'),
    'bets_count', (select count(*) from public.bets),

-- ---------- Корректировка баланса + транзакция admin_adjust (атомарно) ----------
create or replace function public.admin_adjust_balance(
  p_telegram_id bigint, p_delta numeric, p_reason text, p_currency text default 'stars'
) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_p public.profiles; v_new numeric; v_admin bigint;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_delta is null or p_delta = 0 then raise exception 'delta must be non-zero' using errcode = '22023'; end if;
  if char_length(coalesce(p_reason, '')) < 3 then raise exception 'reason required (min 3 chars)' using errcode = '22023'; end if;
  if p_currency not in ('stars', 'usdt') then raise exception 'bad currency' using errcode = '22023'; end if;

  select * into v_p from public.profiles where telegram_id = p_telegram_id for update; -- защита от гонок
  if not found then raise exception 'profile not found' using errcode = 'P0002'; end if;

  if p_currency = 'stars' then
    v_new := v_p.balance + p_delta;
    if v_new < 0 then raise exception 'balance would go negative' using errcode = '22023'; end if;
    update public.profiles set balance = v_new where id = v_p.id;
  else
    v_new := v_p.balance_usdt + p_delta;
    if v_new < 0 then raise exception 'balance would go negative' using errcode = '22023'; end if;
    update public.profiles set balance_usdt = v_new where id = v_p.id;
  end if;

  select telegram_id into v_admin from public.profiles where id = auth.uid();
  insert into public.transactions (user_id, type, amount, currency, status, processed_at, meta)
  values (v_p.id, 'admin_adjust', p_delta, p_currency, 'completed', now(),
          jsonb_build_object('reason', p_reason, 'admin_telegram_id', v_admin));

  return jsonb_build_object('telegram_id', p_telegram_id, 'currency', p_currency, 'new_balance', v_new);
end $$;

-- ---------- Review заявок на вывод ----------
create or replace function public.admin_review_withdrawal(
  p_tx_id uuid, p_approve boolean, p_tx_hash text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_t public.transactions; v_admin bigint;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;

  select * into v_t from public.transactions where id = p_tx_id for update;
  if not found then raise exception 'transaction not found' using errcode = 'P0002'; end if;
  if v_t.type <> 'withdraw' or v_t.status <> 'pending' then
    raise exception 'not a pending withdrawal' using errcode = '22023';
  end if;

  select telegram_id into v_admin from public.profiles where id = auth.uid();

  if p_approve then
    -- Подтверждение только с доказательством ручной отправки
    if char_length(coalesce(p_tx_hash, '')) < 8 then raise exception 'tx_hash required' using errcode = '22023'; end if;
    update public.transactions set status = 'completed', processed_at = now(),
      meta = meta || jsonb_build_object('tx_hash', p_tx_hash, 'reviewed_by', v_admin)
    where id = v_t.id;
  else
    update public.transactions set status = 'rejected', processed_at = now(),
      meta = meta || jsonb_build_object('reviewed_by', v_admin)
    where id = v_t.id;
    -- Возврат суммы, зарезервированной при создании заявки (этап 6)
    if v_t.currency = 'usdt' then
      update public.profiles set balance_usdt = balance_usdt + abs(v_t.amount) where id = v_t.user_id;
    else
      update public.profiles set balance = balance + abs(v_t.amount) where id = v_t.user_id;
    end if;
  end if;

  return jsonb_build_object('id', v_t.id, 'status', case when p_approve then 'completed' else 'rejected' end);
end $$;

-- ---------- Права: только authenticated (anon не должен вызывать RPC) ----------
revoke all on function public.admin_me() from public, anon;
revoke all on function public.admin_stats() from public, anon;
revoke all on function public.admin_adjust_balance(bigint, numeric, text, text) from public, anon;
revoke all on function public.admin_review_withdrawal(uuid, boolean, text) from public, anon;
revoke all on function public.admin_create_broadcast(text, jsonb) from public, anon;
grant execute on function public.admin_me() to authenticated;
grant execute on function public.admin_stats() to authenticated;
grant execute on function public.admin_adjust_balance(bigint, numeric, text, text) to authenticated;
grant execute on function public.admin_review_withdrawal(uuid, boolean, text) to authenticated;
grant execute on function public.admin_create_broadcast(text, jsonb) to authenticated;

-- ---------- Cron: дозавершает рассылку, если админ закрыл вкладку ----------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron')
     and exists (select 1 from pg_extension where extname = 'pg_net') then
    if exists (select 1 from cron.job where jobname = 'admin-broadcast-worker') then
      perform cron.unschedule('admin-broadcast-worker');
    end if;
    perform cron.schedule('admin-broadcast-worker', '30 seconds', $job$
      select net.http_post(
        url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
               || '/functions/v1/admin-broadcast',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')
        ),
        body := '{"limit":50}'::jsonb,
        timeout_milliseconds := 20000
      );
    $job$);
  end if;
end $$;
    'turnover', (select coalesce(sum(amount), 0) from public.bets),
    'house_profit', (select coalesce(sum(amount) - sum(payout), 0) from public.bets),
    'pending_withdrawals', (select count(*) from public.transactions where type = 'withdraw' and status = 'pending'),
    'stars_deposits', (select coalesce(sum(amount), 0) from public.transactions where type = 'deposit' and currency = 'stars' and status = 'completed'),
    'usdt_deposits', (select coalesce(sum(amount), 0) from public.transactions where type = 'deposit' and currency = 'usdt' and status = 'completed')
  );
end $$;