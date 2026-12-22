-- Секреты исходов (бросок, монета, мины, число). Клиентского доступа НЕТ:
-- RLS включён, политик нет, гранты отозваны — только service_role / Edge Functions.
-- Хранить секрет в game_sessions.result нельзя: игрок читает свои сессии через PostgREST.
create table if not exists public.game_secrets (
  session_id uuid primary key references public.game_sessions(id) on delete cascade,
  secret     jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.game_secrets enable row level security;
revoke all on public.game_secrets from anon, authenticated;