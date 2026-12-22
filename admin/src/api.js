// Единственная точка доступа к данным: PostgREST с anon key + JWT админа.
// RLS-политики is_admin() решают, что видно; RPC дополнительно проверяют is_admin() внутри.
import { SUPABASE_URL, ANON_KEY, FUNCTIONS_URL, PAGE_SIZE } from "./config.js";
import { getSession, clearSession } from "./session.js";

function headers(extra = {}) {
  const s = getSession();
  return {
    apikey: ANON_KEY,
    Authorization: `Bearer ${s?.token ?? ANON_KEY}`,
    "Content-Type": "application/json",
    ...extra,
  };
}

export async function rest(path, { method = "GET", body, prefer } = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method,
    headers: headers(prefer ? { Prefer: prefer } : {}),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) { clearSession(); location.replace("./index.html"); throw new Error("Сессия истекла"); }
  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    throw new Error(e.message || e.hint || `Ошибка ${res.status}`);
  }
  const range = res.headers.get("content-range");
  const total = range?.split("/")[1];
  return {
    data: await res.json().catch(() => null),
    total: total && total !== "*" ? Number(total) : null,
  };
}

export async function rpc(fn, args = {}) {
  return (await rest(`rpc/${fn}`, { method: "POST", body: args })).data;
}

/* ---------- выборки ---------- */
export async function fetchUsers({ q = "", page = 0 }) {
  const p = new URLSearchParams();
  p.set("select", "id,telegram_id,nickname,balance,balance_usdt,created_at");
  p.set("order", "created_at.desc");
  p.set("limit", String(PAGE_SIZE));
  p.set("offset", String(page * PAGE_SIZE));
  if (q.trim()) {
    const clean = q.replace(/[(),*%]/g, "").trim();
    if (/^\d+$/.test(clean)) p.set("or", `(telegram_id.eq.${clean},nickname.ilike.*${clean}*)`);
    else if (clean) p.set("nickname", `ilike.*${clean}*`);
  }
  return rest(`profiles?${p}`, { prefer: "count=exact" });
}

export async function fetchBets({ telegram = "", game = "", from = "", to = "", page = 0 }) {
  const p = new URLSearchParams();
  p.set("select", "id,amount,currency,odds,payout,status,created_at,profiles!inner(nickname,telegram_id),game_sessions!inner(games!inner(slug,title))");
  p.set("order", "created_at.desc");
  p.set("limit", String(PAGE_SIZE));
  p.set("offset", String(page * PAGE_SIZE));
  if (/^\d+$/.test(telegram)) p.set("profiles.telegram_id", `eq.${telegram}`);
  if (game) p.set("game_sessions.games.slug", `eq.${game}`);
  if (from) p.append("created_at", `gte.${new Date(from).toISOString()}`);
  if (to) p.append("created_at", `lte.${new Date(to + "T23:59:59").toISOString()}`);
  return rest(`bets?${p}`, { prefer: "count=exact" });
}

export const fetchGames = () => rest("games?select=id,slug,title,mode,is_enabled,config&order=slug");
export const fetchWithdrawals = () => rest(
  "transactions?select=id,amount,currency,status,created_at,meta,profiles(nickname,telegram_id)&type=eq.withdraw&status=eq.pending&order=created_at.asc&limit=100"
);
export const fetchAdjustments = () => rest(
  "transactions?select=id,amount,currency,created_at,meta,profiles(nickname,telegram_id)&type=eq.admin_adjust&order=created_at.desc&limit=10"
);
export const fetchBroadcasts = () => rest("broadcasts?select=id,message,segment,status,total,sent,failed,created_at&order=created_at.desc&limit=10");

export function setGameEnabled(id, value) {
  return rest(`games?id=eq.${id}`, { method: "PATCH", body: { is_enabled: value }, prefer: "return=representation" });
}

/* ---------- рассылка: воркер держит токен бота на сервере ---------- */
export async function callBroadcastWorker(broadcastId, limit = 50) {
  const res = await fetch(`${FUNCTIONS_URL}/admin-broadcast`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ broadcast_id: broadcastId, limit }),
  });
  if (res.status === 401) { clearSession(); location.replace("./index.html"); throw new Error("Сессия истекла"); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Ошибка ${res.status}`);
  return data;
}