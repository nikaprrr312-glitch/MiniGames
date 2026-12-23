// Webhook бота: Stars (XTR). grammY выбран как нативный Deno-фреймворк.
// Деплой: supabase functions deploy telegram-bot --no-verify-jwt
// setWebhook с secret_token (см. инструкцию) — без него endpoint открыт всем.
import { Bot } from "npm:grammy@1.30.0";
import { sql } from "../_shared/util.ts";

const bot = new Bot(Deno.env.get("BOT_TOKEN")!);
try {
  await bot.init();
  console.log("Bot initialized successfully");
} catch (e) {
  console.error("Bot init failed:", e.message);
  throw e;
}
const WEBHOOK_SECRET = Deno.env.get("BOT_WEBHOOK_SECRET")!;
bot.catch((e) => console.error("bot error:", e));


bot.command("start", async (ctx) => {
  await ctx.reply("Добро пожаловать! Откройте игру:", {
    reply_markup: {
      inline_keyboard: [[{ text: "🎮 Играть", web_app: { url: Deno.env.get("MINI_APP_URL")! } }]],
    },
  });
});

// /stars 100 — invoice прямо в чат (альтернатива openInvoice из Mini App).
// provider_token для XTR ОБЯЗАН быть пустой строкой.
bot.command("stars", async (ctx) => {
  const amount = Math.floor(Number(String(ctx.match).trim()));
  if (!Number.isInteger(amount) || amount < 1 || amount > 10000) {
    return ctx.reply("Формат: /stars 100 (целое число Stars, 1–10000).");
  }
  const [p] = await sql`select id from profiles where telegram_id = ${ctx.from.id}`;
  if (!p) return ctx.reply("Сначала откройте Mini App и создайте профиль.");

  const [intent] = await sql`
    insert into payment_intents (user_id, currency, amount)
    values (${p.id}, 'stars', ${amount}) returning id`;

  await ctx.replyWithInvoice(
    "Пополнение Stars", `${amount} Stars на игровой баланс`,
    String(intent.id), "", "XTR", [{ label: "Stars", amount }],
  );
});

// pre_checkout_query: ответить нужно за 10 секунд. Проверяем интент, сумму, плательщика.
bot.on("pre_checkout_query", async (ctx) => {
  const q = ctx.preCheckoutQuery;
  const [intent] = await sql`
    select i.amount, i.status, i.expires_at, p.telegram_id
    from payment_intents i join profiles p on p.id = i.user_id
    where i.id = ${q.invoice_payload} and i.currency = 'stars'`;

  const ok = q.currency === "XTR" && intent
    && intent.status === "created"
    && new Date(intent.expires_at) > new Date()
    && Number(intent.amount) === q.total_amount
    && String(intent.telegram_id) === String(q.from.id);

  await ctx.answerPreCheckoutQuery(ok, ok ? undefined : {
    error_message: "Счёт недействителен или истёк. Создайте новый в приложении.",
  });
});

// successful_payment: зачисляем Stars атомарно и идемпотентно (Telegram ретраит апдейты).
bot.on("message:successful_payment", async (ctx) => {
  const sp = ctx.message.successful_payment;
  if (sp.currency !== "XTR") return;

  await sql.begin(async (tx) => {
    const [intent] = await tx`
      select i.*, p.telegram_id from payment_intents i join profiles p on p.id = i.user_id
      where i.id = ${sp.invoice_payload} and i.currency = 'stars'
      for update of i`;
    if (!intent) return;
    if (String(intent.telegram_id) !== String(ctx.from.id)) return;
    if (Number(intent.amount) !== sp.total_amount) return; // сумма не совпала — не зачисляем

    // Идемпотентность: telegram_payment_charge_id уникален (partial unique index этапа 3)
    const [dep] = await tx`
      insert into transactions (user_id, type, amount, currency, status, external_id, processed_at, meta)
      values (${intent.user_id}, 'deposit', ${sp.total_amount}, 'stars', 'completed',
              ${sp.telegram_payment_charge_id}, now(),
              ${JSON.stringify({ order_info: sp.order_info ?? null })}::jsonb)
      on conflict (external_id) where external_id is not null do nothing
      returning id`;
    if (!dep) return; // этот charge_id уже обработан

    await tx`update profiles set balance = balance + ${sp.total_amount} where id = ${intent.user_id}`;
    await tx`update payment_intents set status = 'paid' where id = ${intent.id}`;
  });

  await ctx.reply(`✅ Зачислено ${sp.total_amount} ★ на игровой баланс.`);
});

Deno.serve(async (req) => {
  if (req.headers.get("x-telegram-bot-api-secret-token") !== WEBHOOK_SECRET) {
    return new Response("forbidden", { status: 403 });
  }
  const update = await req.json();
  await bot.handleUpdate(update);
  return new Response("ok");
});