// Отправка рассылки батчами. Токен бота — только здесь, в браузер не попадает.
// Вызов: админ (JWT проверяется через PostgREST + RLS admin_users) или cron (service_role).
// Лимит Telegram ~30 сообщений/с → пауза 40 мс между отправками (~25/s).
import { sql, handle, HttpError } from "../_shared/util.ts";
import { timingSafeEqual } from "node:crypto";

const BOT_TOKEN = Deno.env.get("BOT_TOKEN")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function isService(req: Request): boolean {
  const a = new TextEncoder().encode(req.headers.get("authorization") ?? "");
  const b = new TextEncoder().encode(`Bearer ${SERVICE_KEY}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function isAdminJwt(req: Request): Promise<boolean> {
  const auth = req.headers.get("authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return false;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/admin_users?select=telegram_id&limit=1`, {
    headers: { apikey: ANON_KEY, Authorization: auth },
  });
  return res.ok && (await res.json()).length > 0;
}

async function sendMessage(chatId: number, text: string) {
  const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
  });
  const data = await res.json();
  if (data.ok) return { ok: true };
  if (data.error_code === 429) return { ok: false, retryAfter: data.parameters?.retry_after ?? 1 };
  if (data.error_code === 403) return { ok: false, blocked: true, error: data.description };
  return { ok: false, error: data.description ?? `error_${data.error_code}` };
}

Deno.serve((req) => handle(req, async () => {
  const service = isService(req);
  if (!service && !(await isAdminJwt(req))) throw new HttpError(403, "forbidden");

  const body = await req.json().catch(() => ({}));
  const limit = Math.min(100, Math.max(1, Number(body.limit ?? 50)));

  // Берём указанную рассылку или самую старую с ожидающими получателями (для cron)
  const [bc] = body.broadcast_id
    ? await sql`select * from broadcasts where id = ${body.broadcast_id}`
    : await sql`
        select b.* from broadcasts b
        where exists (select 1 from broadcast_recipients r where r.broadcast_id = b.id and r.status = 'pending')
        order by b.created_at limit 1`;
  if (!bc) return { done: true, sent: 0, failed: 0, remaining: 0 };

  await sql`update broadcasts set status = 'sending' where id = ${bc.id} and status = 'pending'`;

  const recipients = await sql`
    select id, telegram_id from broadcast_recipients
    where broadcast_id = ${bc.id} and status = 'pending'
    order by id limit ${limit}`;

  let sent = 0, failed = 0;
  for (const r of recipients) {
    let result = await sendMessage(r.telegram_id, bc.message);
    if (!result.ok && result.retryAfter) { // флуд-контроль: ждём и повторяем один раз
      await sleep(result.retryAfter * 1000);
      result = await sendMessage(r.telegram_id, bc.message);
    }
    if (result.ok) {
      sent++;
      await sql`update broadcast_recipients set status = 'sent', processed_at = now(), error = null where id = ${r.id}`;
    } else {
      failed++;
      await sql`update broadcast_recipients set status = ${result.blocked ? "blocked" : "failed"},
                processed_at = now(), error = ${result.error ?? "unknown"} where id = ${r.id}`;
    }
    await sleep(40); // держимся под лимитом Telegram
  }

  await sql`update broadcasts set sent = sent + ${sent}, failed = failed + ${failed} where id = ${bc.id}`;
  const [{ remaining }] = await sql`
    select count(*)::int as remaining from broadcast_recipients
    where broadcast_id = ${bc.id} and status = 'pending'`;
  if (remaining === 0) {
    await sql`update broadcasts set status = 'done', finished_at = now() where id = ${bc.id}`;
  }
  return { broadcast_id: bc.id, sent, failed, remaining };
}));