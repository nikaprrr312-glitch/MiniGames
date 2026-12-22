// Аутентификация Telegram Mini App: проверка initData + выдача кастомного JWT для PostgREST.
//
// Подготовка и деплой:
//   supabase secrets set BOT_TOKEN=<токен бота> SUPABASE_JWT_SECRET=<Legacy JWT Secret (HS256) из Dashboard → Settings → API>
//   supabase functions deploy auth --no-verify-jwt
// --no-verify-jwt обязателен: функция вызывается ДО появления Supabase-сессии.
//
// Ответ 200: { user: { id, first_name, username, photo_url }, token, expires_in }
// JWT несёт claim telegram_id — на него завязаны RLS-политики profiles.

import { timingSafeEqual } from "node:crypto"; // это и есть crypto.timingSafeEqual (Node API доступен в Deno)

const BOT_TOKEN = Deno.env.get("BOT_TOKEN") ?? "";
const JWT_SECRET = Deno.env.get("SUPABASE_JWT_SECRET") ?? "";
const enc = new TextEncoder();
const JWT_TTL_SEC = 3600; // час — как и окно валидности initData

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*", // при желании замените на домен Vercel
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

// HMAC-SHA256 через Web Crypto (глобальный crypto.subtle не конфликтует с node:crypto)
async function hmac(keyBytes: Uint8Array, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}

function hexToBytes(hex: string): Uint8Array {
  // hash SHA-256 — строго 64 hex-символа; мусор сразу отбраковываем
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) return new Uint8Array(0);
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

function b64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

// Кастомный JWT (HS256), который PostgREST примет как сессию роли authenticated.
async function signJwt(telegramId: number): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = b64url(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const payload = b64url(enc.encode(JSON.stringify({
    role: "authenticated",           // под этой ролью PostgREST применяет RLS-политики
    aud: "authenticated",
    iss: "supabase",
    sub: crypto.randomUUID(),        // auth.uid() в политиках не используется — ключ доступа telegram_id
    telegram_id: String(telegramId), // строкой, чтобы не потерять точность bigint в JSON
    iat: nowSec,
    exp: nowSec + JWT_TTL_SEC,
  })));
  const sig = await hmac(enc.encode(JWT_SECRET), `${header}.${payload}`);
  return `${header}.${payload}.${b64url(sig)}`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS }); // preflight
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!BOT_TOKEN || !JWT_SECRET) return json({ error: "server_misconfigured" }, 500);

  let initData: unknown;
  try {
    ({ initData } = await req.json());
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  if (typeof initData !== "string" || initData.length === 0) {
    return json({ error: "initData_required" }, 400);
  }

  const params = new URLSearchParams(initData); // значения декодируются ровно один раз — как требует Telegram
  const hash = params.get("hash") ?? "";
  params.delete("hash");      // hash не входит в data-check-string
  params.delete("signature"); // Ed25519-подпись для сторонних проверок, в HMAC не участвует

  // data-check-string: все поля по алфавиту, "key=value", разделитель \n
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");

  // secret_key = HMAC_SHA256(key="WebAppData", data=bot_token); затем HMAC от data-check-string
  const secretKey = await hmac(enc.encode("WebAppData"), BOT_TOKEN);
  const expected = await hmac(secretKey, dataCheckString);
  const received = hexToBytes(hash);

  // timingSafeEqual бросает исключение при разной длине — длину сверяем заранее
  // (длина хеша публична и фиксирована, утечки по времени здесь нет)
  const signatureOk =
    received.length === expected.length && timingSafeEqual(expected, received);
  if (!signatureOk) return json({ error: "invalid_signature" }, 403);

  // auth_date: не старше 1 часа; +60с допуска на рассинхрон часов клиента
  const authDate = Number(params.get("auth_date"));
  const nowSec = Math.floor(Date.now() / 1000);
  if (!Number.isInteger(authDate) || nowSec - authDate > 3600 || authDate - nowSec > 60) {
    return json({ error: "initdata_expired" }, 403);
  }

  // user приходит JSON-строкой внутри initData и уже покрыт проверенной подписью
  let tgUser: Record<string, unknown>;
  try {
    tgUser = JSON.parse(params.get("user") ?? "");
  } catch {
    return json({ error: "invalid_user" }, 403);
  }
  const telegramId = Number(tgUser.id);
  if (!Number.isSafeInteger(telegramId) || telegramId <= 0) {
    return json({ error: "invalid_user" }, 403);
  }

  const user = {
    id: telegramId,
    first_name: typeof tgUser.first_name === "string" ? tgUser.first_name : "",
    username: typeof tgUser.username === "string" ? tgUser.username : null,
    photo_url: typeof tgUser.photo_url === "string" ? tgUser.photo_url : null,
  };

  return json({ user, token: await signJwt(telegramId), expires_in: JWT_TTL_SEC });
});