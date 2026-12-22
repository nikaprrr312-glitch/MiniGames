// Вход: Telegram Login Widget (подпись проверяет сервер) либо telegram_id + код доступа.
// Клиент НИКОГДА не проверяет подпись сам и не хранит секретов.
import { BOT_USERNAME, FUNCTIONS_URL } from "./config.js";
import { setSession } from "./session.js";

async function loginRequest(body) {
  const res = await fetch(`${FUNCTIONS_URL}/admin-login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const map = {
      not_admin: "Вы не администратор",
      bad_code: "Неверный код доступа",
      widget_invalid: "Telegram-подпись недействительна, попробуйте снова",
      code_login_disabled: "Вход по коду отключён на сервере",
    };
    throw new Error(map[data.error] ?? `Ошибка входа (${res.status})`);
  }
  setSession(data);
}

export function initLogin(onSuccess) {
  const err = document.getElementById("login-error");

  // Глобальный колбэк для виджета: Telegram вызывает его с объектом пользователя
  window.onTelegramAuth = async (user) => {
    err.textContent = "";
    try { await loginRequest({ mode: "widget", widget: user }); onSuccess(); }
    catch (e) { err.textContent = e.message; }
  };

  const script = document.createElement("script");
  script.async = true;
  script.src = "https://telegram.org/js/telegram-widget.js?22";
  script.setAttribute("data-telegram-login", BOT_USERNAME);
  script.setAttribute("data-size", "large");
  script.setAttribute("data-onauth", "onTelegramAuth(user)");
  script.setAttribute("data-request-access", "write");
  document.getElementById("tg-widget").appendChild(script);

  document.getElementById("code-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    err.textContent = "";
    const telegram_id = document.getElementById("code-tid").value.trim();
    const code = document.getElementById("code-secret").value;
    if (!/^\d+$/.test(telegram_id)) { err.textContent = "telegram_id должен быть числом"; return; }
    try { await loginRequest({ mode: "code", telegram_id: Number(telegram_id), code }); onSuccess(); }
    catch (e2) { err.textContent = e2.message; }
  });
}