// Общие утилиты place-bet / finish-bet.
// Деплой: supabase functions deploy place-bet finish-bet --no-verify-jwt
// (у клиента кастомный JWT из auth-функции, шлюз не должен требовать Supabase-сессию).
// SUPABASE_DB_URL инжектится платформой автоматически.
import postgres from "https://deno.land/x/postgresjs@v3.4.4/mod.js";

// Один коннект на изолят; prepare:false — совместимость с pgbouncer (transaction pooling).
export const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, {
  max: 1, idle_timeout: 10, connect_timeout: 10, prepare: false,
});

export const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
};

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status, headers: { ...CORS, "Content-Type": "application/json" },
  });
}

// Единая обёртка: CORS, метод, обработка ошибок.
export async function handle(req: Request, fn: () => Promise<unknown>): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  try {
    return json(await fn());
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: "internal" }, 500);
  }
}

// Личность проверяем через PostgREST: он валидирует подпись кастомного JWT,
// а RLS profiles вернёт строку, только если claim telegram_id принадлежит владельцу токена.
// Форжить claim без JWT-секрета нельзя → возвращённый profile.id достоверен.
export async function resolveProfile(req: Request): Promise<{ id: string }> {
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) throw new HttpError(401, "no_token");
  let tid: unknown;
  try {
    const b64 = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    tid = JSON.parse(atob(b64)).telegram_id;
  } catch { throw new HttpError(401, "bad_token"); }
  if (!/^\d+$/.test(String(tid))) throw new HttpError(401, "bad_token");

  const res = await fetch(
    `${Deno.env.get("SUPABASE_URL")}/rest/v1/profiles?select=id&telegram_id=eq.${tid}`,
    { headers: { apikey: Deno.env.get("SUPABASE_ANON_KEY")!, Authorization: `Bearer ${token}` } },
  );
  if (res.status === 401) throw new HttpError(401, "token_expired");
  if (!res.ok) throw new HttpError(502, "profile_lookup_failed");
  const rows = await res.json();
  if (!rows[0]) throw new HttpError(403, "profile_not_found");
  return rows[0];
}

// Криптостойкий randInt без modulo-bias (rejection sampling).
export function randInt(n: number): number {
  const limit = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  do { crypto.getRandomValues(buf); } while (buf[0] >= limit);
  return buf[0] % n;
}

export const round2 = (n: number) => Math.round(n * 100) / 100;

// Честный множитель мин: произведение (25-i)/(25-M-i), минус комиссия казино.
export function minesMultiplier(opened: number, mines: number, commission: number): number {
  let m = 1;
  for (let i = 0; i < opened; i++) m *= (25 - i) / (25 - mines - i);
  return round2(m * (1 - commission));
}

export function fixedOdds(slug: string, pick: unknown, commission: number): number {
  const k = 1 - commission;
  if (slug === "coin") return round2(2 * k);
  if (slug === "guess") return round2(100 * k);
  if (slug === "dice") return round2(((pick as { type?: string })?.type === "exact" ? 6 : 2) * k);
  return 1; // mines — динамический множитель
}

export function validatePick(slug: string, pick: any): void {
  if (slug === "coin" && (pick === "heads" || pick === "tails")) return;
  if (slug === "guess" && Number.isInteger(pick) && pick >= 1 && pick <= 100) return;
  if (slug === "dice") {
    if (pick?.type === "exact" && Number.isInteger(pick.value) && pick.value >= 1 && pick.value <= 6) return;
    if (pick?.type === "range" && ((pick.from === 1 && pick.to === 3) || (pick.from === 4 && pick.to === 6))) return;
  }
  if (slug === "mines" && pick == null) return;
  throw new HttpError(400, "invalid_pick");
}

// Секретный исход генерируется ДО начала игры и клиенту не выдаётся.
export function makeSecret(slug: string, minesCount: number): Record<string, unknown> {
  if (slug === "dice") return { roll: randInt(6) + 1 };
  if (slug === "coin") return { flip: randInt(2) ? "heads" : "tails" };
  if (slug === "guess") return { number: randInt(100) + 1 };
  const mines = new Set<number>();
  while (mines.size < minesCount) mines.add(randInt(25));
  return { mines: [...mines] };
}

export function publicConfig(slug: string, cfg: any) {
  return {
    min_bet: Number(cfg?.min_bet ?? 1),
    max_bet: Number(cfg?.max_bet ?? 100),
    commission: Number(cfg?.commission ?? 0.05),
    mines_count: slug === "mines" ? Number(cfg?.mines_count ?? 3) : undefined,
  };
}