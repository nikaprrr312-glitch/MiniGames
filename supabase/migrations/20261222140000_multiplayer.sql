-- ============================================================================
-- Мультиплеер: очередь матчмейкинга, приватные Realtime-каналы, таймауты.
-- Идемпотентно: IF NOT EXISTS / DROP+CREATE / DO-блоки.
-- ============================================================================

-- Очередь: одна запись на пользователя (PK user_id) — защита от спама заявками.
-- mode добавлен к ТЗ: duo не должен матчиться с multi.
create table if not exists public.matchmaking_queue (
  user_id    uuid primary key references public.profiles(id) on delete cascade,
  game_id    uuid not null references public.games(id) on delete cascade,
  mode       text not null check (mode in ('multi','duo')),
  bet_amount numeric(18,6) not null check (bet_amount > 0),
  created_at timestamptz not null default now()
);

-- Индекс под точный матч: игра + режим + ставка + FIFO по времени
create index if not exists idx_queue_match
  on public.matchmaking_queue (game_id, mode, bet_amount, created_at);

alter table public.matchmaking_queue enable row level security;
revoke all on public.matchmaking_queue from anon, authenticated;
-- Политик нет: очередь читает/пишет только Edge Function (service_role).
-- Клиент управляет заявкой через find-match (action: find / cancel).

-- Быстрый поиск протухших активных сессий для sweep-таймаутов
create index if not exists idx_sessions_active_multi
  on public.game_sessions (created_at)
  where status = 'active' and mode in ('multi','duo');

-- ----------------------------------------------------------------------------
-- Realtime Broadcast: приватные каналы. INSERT-политик НЕТ намеренно:
-- публиковать в канал может только сервер (service_role обходит RLS),
-- поэтому все события 'state' на канале гарантированно серверные.
-- ----------------------------------------------------------------------------
alter table realtime.messages enable row level security;

-- Канал сессии: получать события могут только её участники
drop policy if exists "session_channel_read" on realtime.messages;
create policy "session_channel_read" on realtime.messages
  for select to authenticated
  using (
    realtime.topic() like 'session:%'
    and exists (
      select 1 from public.game_sessions s
      where s.id::text = split_part(realtime.topic(), ':', 2)
        and (s.player1_id = public.current_profile_id()
          or s.player2_id = public.current_profile_id())
    )
  );

-- Персональный канал: пуш «матч найден» ожидающему игроку
drop policy if exists "user_channel_read" on realtime.messages;
create policy "user_channel_read" on realtime.messages
  for select to authenticated
  using (realtime.topic() = 'user:' || public.current_profile_id()::text);

-- ----------------------------------------------------------------------------
-- Таймауты: cron каждые 5 секунд вызывает submit-move {action:'sweep'}.
-- Вся игровая логика остаётся в TypeScript (единый источник правды).
-- Подготовка (один раз, вручную):
--   1) Dashboard → Database → Extensions: включить pg_cron и pg_net.
--   2) select vault.create_secret('https://<project>.supabase.co', 'project_url');
--      select vault.create_secret('<service_role_key>', 'service_role_key');
-- ----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron')
     and exists (select 1 from pg_extension where extname = 'pg_net') then

    if exists (select 1 from cron.job where jobname = 'multi-timeout-sweep') then
      perform cron.unschedule('multi-timeout-sweep');
    end if;

    perform cron.schedule('multi-timeout-sweep', '5 seconds', $job$
      select net.http_post(
        url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
               || '/functions/v1/submit-move',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')
        ),
        body := '{"action":"sweep"}'::jsonb,
        timeout_milliseconds := 5000
      );
    $job$);
  end if;
end $$;