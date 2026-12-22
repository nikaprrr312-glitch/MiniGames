// Приём сообщений от Telegram (webhook) и кнопка запуска Mini App.
const TG = "https://api.telegram.org";

export async function telegramWebhook(req, res) {
  const SECRET = process.env.WEBHOOK_SECRET ?? "";
  const BOT = process.env.BOT_TOKEN ?? "";
  const APP_URL = process.env.MINI_APP_URL ?? "";

  // Защита: принимаем только запросы с нашим секретом от Telegram
  if (req.get("x-telegram-bot-api-secret-token") !== SECRET) return res.status(403).end();

  const msg = req.body?.message;
  if (msg?.text === "/start") {
    await fetch(`${TG}/bot${BOT}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: msg.chat.id,
        text: "Добро пожаловать! Жми кнопку и играй:",
        reply_markup: {
          inline_keyboard: [[{ text: "🎮 Играть", web_app: { url: APP_URL } }]],
        },
      });
    }
  res.json({ ok: true });
}