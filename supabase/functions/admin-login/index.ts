// Выдача админ-JWT. Два способа: Telegram Login Widget (проверка подписи)
// или telegram_id + ADMIN_ACCESS_CODE (константное сравнение, задержка при ошибке).
// Деплой: supabase functions deploy admin-login --no-verify-jwt
import { sql, handle, HttpError } from "../_shared/util.ts";
import { timingSafeEqual } from "node:crypto";

const BOT_TOKEN = Deno.env.get("BOT_TOKEN") ?? "";
const JWT_SECRET = Deno.env.get("SUPABASE_JWT_SECRET") ?? "";
const ADMIN_CODE = Deno.env.get("ADMIN_ACCESS_CODE") ?? "";
const TTL = 4 * 3600; // 4 часа — админ-сессия
const enc = new TextEncoder();

async function hmac(key: Uint8Array, data: string): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(data)));
}

function b64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

// ВАЖНО: у Login Widget secret = SHA256(bot_token), а не HMAC("WebAppData", ...) как у initData.
async function verifyWidget(payload: Record<string, unknown>): Promise<number | null> {
  const hash = String(payload.hash ?? "");
  if (!/^[0-9a-f]{64}$/i.test(hash)) return null;
  const dcs = Object.entries(payload)
    .filter(([k]) => k !== "hash")
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
  const secret = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(BOT_TOKEN)));
  const expected = await hmac(secret, dcs);
  const received = new Uint8Array(32);
  for (let i = 0; i < 32; i++) received[i] = parseInt(hash.slice(i * 2, i * 2 + 2), 16);
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null;

  const authDate = Number(payload.auth_date);
  if (!Number.isInteger(authDate) || Math.floor(Date.now() / 1000) - authDate > 86400) return null;
  const id = Number(payload.id);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

async function signJwt(profileId: string, telegramId: number): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const payload = b64url(enc.encode(JSON.stringify({
    role: "authenticated",
    aud: "authenticated",
    iss: "supabase",
    sub: profileId,                    // is_admin() сверяет auth.uid() = profiles.id
    telegram_id: String(telegramId),
    iat: now,
    exp: now + TTL,
  })));
  const sig = await hmac(enc.encode(JWT_SECRET), `${header}.${payload}`);
  return `${header}.${payload}.${b64url(sig)}`;
}

Deno.serve((req) => handle(req, async () => {
  if (!BOT_TOKEN || !JWT_SECRET) throw new HttpError(500, "server_misconfigured");
  const { mode, widget, telegram_id, code } = await req.json().catch(() => { throw new HttpError(400, "bad_json"); });

  let tid: number;
  if (mode === "widget") {
    const verified = await verifyWidget(widget ?? {});
    if (!verified) throw new HttpError(403, "widget_invalid");
    tid = verified;
  } else if (mode === "code") {
    if (!ADMIN_CODE) throw new HttpError(500, "code_login_disabled");
    const a = enc.encode(String(code ?? ""));
    const b = enc.encode(ADMIN_CODE);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      await new Promise((r) => setTimeout(r, 500)); // замедляем перебор
      throw new HttpError(403, "bad_code");
    }
    tid = Number(telegram_id);
    if (!Number.isSafeInteger(tid) || tid <= 0) throw new HttpError(400, "bad_telegram_id");
  } else {
    throw new HttpError(400, "bad_mode");
  }

  // Админ должен быть в admin_users и иметь профиль (FK этапа 3)
  const [row] = await sql`
    select p.id, p.nickname, p.telegram_id
    from admin_users a join profiles p on p.telegram_id = a.telegram_id
    where a.telegram_id = ${tid}`;
  if (!row) throw new HttpError(403, "not_admin");

  return {
    token: await signJwt(row.id, row.telegram_id),
    expires_in: TTL,
    admin: { telegram_id: row.telegram_id, nickname: row.nickname },
  };
}));