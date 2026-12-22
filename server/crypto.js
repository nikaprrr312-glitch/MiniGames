// Криптография для	initData проверки и JWT.
// Вся математика опирается на spec от Telegram: https://core.telegram.org/bots#receiving-updates
import crypto from "node:crypto";

const enc = new TextEncoder();

// HMAC-SHA256 — тот же алгоритм, что и у Telegram
function hmac(key, data) {
  return crypto.createHmac("sha256", key).update(data).digest();
}

// Проверка initData от Telegram
export function verifyInitData(initData, botToken) {
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return null;
  params.delete("hash");
  params.delete("signature");

  // data-check-string: все поля по алфавиту, "key=value", разделитель \n
  const dcs = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");

  // secret_key = HMAC_SHA256(key="WebAppData", data=bot_token)
  const secret = hmac("WebAppData", botToken);
  const expected = hmac(secret, dcs);
  const got = Buffer.from(hash, "hex");

  if (got.length !== expected.length || !crypto.timingSafeEqual(got, expected))
    return null;

  const authDate = Number(params.get("auth_date"));
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isInteger(authDate) || now - authDate > 3600 || authDate - now > 60)
    return null;

  try { return JSON.parse(params.get("user")); } catch { return null; }
}

// Утилиты
export function round2(n) { return Math.round(n * 100) / 100; }
export function randInt(n) { return crypto.randomInt(n); }

// JWT (HS256) — выдача токена для PostgREST
function b64u(b) {
  return Buffer.from(b).toString("base64url");
}
function b64uFromObj(obj) {
  return b64u(enc.encode(JSON.stringify(obj)));
}
export function signJwt(payload, secret, ttl = 3600) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64u({ ...payload, iat: now, exp: now + ttl });
  const sig = hmac(secret, `${head}.${body}`).toString("base64url");
  return `${head}.${body}.${sig}`;
}
export function verifyJwt(token, secret) {
  try {
    const [h, b, s] = token.split(".");
    const expect = hmac(secret, `${h}.${b}`).toString("base64url");
    if (s !== expect) return null;
    const payload = JSON.parse(Buffer.from(b, "base64url").toString());
    if (payload.exp * 1000 < Date.now()) return null;
    return payload;
  } catch { return null; }
}