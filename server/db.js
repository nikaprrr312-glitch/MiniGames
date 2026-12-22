// Все таблицы одним блоком. CREATE IF NOT EXISTS => можно запускать повторно.
export const SCHEMA = `
create table if not exists profiles (
  id uuid primary key default gen_random_uuid(),
  telegram_id bigint unique not null,
  nickname text unique,
  balance numeric not null default 0,
  balance_usdt numeric not null default 0,
  created_at timestamptz not null default now()
);
create table if not exists games (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  title text not null,
  mode text not null,
  is_enabled boolean not null default true,
  config jsonb not null default '{}'::jsonb
);
create table if not exists game_sessions (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references games(id),
  mode text not null,
  status text not null default 'active',
  player1_id uuid not null references profiles(id),
  player2_id uuid references profiles(id),
  bet_amount numeric not null,
  bet_currency text not null default 'stars',
  result jsonb,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create table if not exists bets (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references game_sessions(id),
  user_id uuid not null references profiles(id),
  amount numeric not null,
  currency text not null default 'stars',
  odds numeric not null default 1,
  payout numeric not null default 0,
  status text not null default 'pending',
  created_at timestamptz not null default now(),
  unique (session_id, user_id)
);
create table if not exists transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id),
  type text not null,
  amount numeric not null,
  currency text not null default 'stars',
  status text not null default 'completed',
  external_id text unique,
  session_id uuid,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  processed_at timestamptz
);
create table if not exists game_secrets (
  session_id uuid primary key references game_sessions(id) on delete cascade,
  secret jsonb not null
);
create table if not exists idempotency_keys (
  user_id uuid not null,
  scope text not null,
  key text not null,
  request_hash text not null,
  status text not null default 'done',
  response jsonb,
  created_at timestamptz not null default now(),
  primary key (user_id, scope, key)
);
insert into games (slug, title, mode, config) values
  ('dice','Кости','solo','{"min_bet":1,"max_bet":500,"commission":0.05}'),
  ('coin','Монетка','solo','{"min_bet":1,"max_bet":500,"commission":0.05}'),
  ('mines','Мины','solo','{"min_bet":1,"max_bet":500,"commission":0.05,"mines_count":3}'),
  ('guess','Угадай число','solo','{"min_bet":1,"max_bet":500,"commission":0.05}')
on conflict (slug) do nothing;
`;

// Пул соединений pg
import { Pool } from "pg";
export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
  idle_timeout: 30000,
  connection_timeout: 2000,
});

// Транзакция с автоматическим commit/rollback
export async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const res = await fn(client);
    await client.query("commit");
    return res;
  } catch (e) {
    await client.query("rollback");
    throw e;
  } finally {
    client.release();
  }
}

// Миграция схемы (вызывать один раз при запуске)
export async function migrate() {
  await pool.query(SCHEMA);
  console.log("[db] schema applied");
}