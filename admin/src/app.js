// Роутинг разделов и рендер. Все данные — через api.js (anon key + RLS).
import { PAGE_SIZE } from "./config.js";
import { getSession, clearSession } from "./session.js";
import {
  rpc, fetchUsers, fetchBets, fetchGames, fetchWithdrawals, fetchAdjustments,
  fetchBroadcasts, setGameEnabled, callBroadcastWorker,
} from "./api.js";
import { initLogin } from "./auth.js";
import { esc, fmtNum, fmtDate, toast, tableHTML, pagerHTML, confirmModal, promptModal, debounce } from "./ui.js";

const view = document.getElementById("view");
const state = {
  users: { q: "", page: 0 },
  bets: { telegram: "", game: "", from: "", to: "", page: 0 },
  stopBroadcast: false,
};
let me = null;

boot();

async function boot() {
  if (!getSession()) {
    document.getElementById("login").hidden = false;
    initLogin(() => location.reload());
    return;
  }
  try {
    me = await rpc("admin_me");
    if (!me?.is_admin) return deny();
  } catch { return deny(); }

  document.getElementById("app").hidden = false;
  document.getElementById("me").textContent = `${me.nickname ?? "admin"} · ${me.telegram_id}`;
  document.getElementById("logout").onclick = () => { clearSession(); location.reload(); };
  document.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => openTab(b.dataset.tab)));
  openTab(location.hash.slice(1) || "stats");
}

function deny() { clearSession(); location.replace("./denied.html"); }

function openTab(name) {
  const tabs = { stats: renderStats, users: renderUsers, balance: renderBalance, withdrawals: renderWithdrawals, games: renderGames, bets: renderBets, broadcast: renderBroadcast };
  const fn = tabs[name] ?? renderStats;
  location.hash = name;
  document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("is-active", b.dataset.tab === name));
  fn().catch((e) => { view.innerHTML = `<p class="error">${esc(e.message)}</p>`; });
}

const card = (label, value) => `<div class="card"><span class="muted">${esc(label)}</span><b>${esc(value)}</b></div>`;

/* ---------- 7. Статистика ---------- */
async function renderStats() {
  view.innerHTML = `<p class="muted">Загрузка…</p>`;
  const s = await rpc("admin_stats");
  view.innerHTML = `<h2>Статистика</h2><div class="cards">
    ${card("Игроков", fmtNum(s.players))}
    ${card("Активных сессий", fmtNum(s.active_sessions))}
    ${card("Оборот ставок ★", fmtNum(s.turnover))}
    ${card("Всего ставок", fmtNum(s.bets_count))}
    ${card("Заявок на вывод", fmtNum(s.pending_withdrawals))}
    ${card("Депозиты ★", fmtNum(s.stars_deposits))}
    ${card("Депозиты USDT", fmtNum(s.usdt_deposits))}
    ${card("Профит дома ★", fmtNum(s.house_profit))}
  </div><button class="btn" id="refresh" type="button">Обновить</button>`;
  document.getElementById("refresh").onclick = () => openTab("stats");
}

/* ---------- 1. Пользователи ---------- */
async function renderUsers() {
  const { data, total } = await fetchUsers(state.users);
  view.innerHTML = `<h2>Пользователи</h2>
    <input id="u-search" class="input" type="search" placeholder="Поиск по nickname или telegram_id" value="${esc(state.users.q)}">
    ${tableHTML(["telegram_id", "Ник", "Баланс ★", "USDT", "Регистрация", ""], data, (u) => `<tr>
      <td>${esc(u.telegram_id)}</td><td>${esc(u.nickname ?? "—")}</td>
      <td>${fmtNum(u.balance)}</td><td>${fmtNum(u.balance_usdt)}</td>
      <td>${fmtDate(u.created_at)}</td>
      <td><button class="btn btn--ghost" data-adjust="${esc(u.telegram_id)}" type="button">Баланс</button></td>
    </tr>`)}
    ${pagerHTML(state.users.page, total, PAGE_SIZE)}`;

  document.getElementById("u-search").addEventListener("input", debounce((e) => {
    state.users.q = e.target.value; state.users.page = 0; renderUsers();
  }));
  view.querySelectorAll("[data-page]").forEach((b) => (b.onclick = () => {
    state.users.page += b.dataset.page === "next" ? 1 : -1; renderUsers();
  }));
  view.querySelectorAll("[data-adjust]").forEach((b) => (b.onclick = () => {
    state.adjustTarget = b.dataset.adjust; openTab("balance");
  }));
}

/* ---------- 2. Изменение баланса ---------- */
async function renderBalance() {
  const { data } = await fetchAdjustments();
  view.innerHTML = `<h2>Изменение баланса</h2>
    <form id="adj-form" class="form">
      <input id="adj-tid" class="input" type="text" inputmode="numeric" placeholder="telegram_id пользователя" value="${esc(state.adjustTarget ?? "")}" required>
      <select id="adj-cur" class="input"><option value="stars">Stars (игровой)</option><option value="usdt">USDT (кошелёк)</option></select>
      <input id="adj-delta" class="input" type="number" step="0.01" placeholder="Сумма: +100 или -50" required>
      <input id="adj-reason" class="input" type="text" placeholder="Причина (обязательно, от 3 символов)" required>
      <button class="btn btn--primary" type="submit">Сохранить (admin_adjust)</button>
    </form>
    <h3>Последние корректировки</h3>
    ${tableHTML(["Дата", "Пользователь", "Сумма", "Валюта", "Причина"], data, (t) => `<tr>
      <td>${fmtDate(t.created_at)}</td>
      <td>${esc(t.profiles?.nickname ?? "—")} (${esc(t.profiles?.telegram_id ?? "")})</td>
      <td>${fmtNum(t.amount)}</td><td>${esc(t.currency)}</td>
      <td>${esc(t.meta?.reason ?? "—")}</td></tr>`)}`;

  document.getElementById("adj-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector("button");
    btn.disabled = true;
    try {
      const r = await rpc("admin_adjust_balance", {
        p_telegram_id: Number(document.getElementById("adj-tid").value.trim()),
        p_delta: Number(document.getElementById("adj-delta").value),
        p_reason: document.getElementById("adj-reason").value.trim(),
        p_currency: document.getElementById("adj-cur").value,
      });
      toast(`Новый баланс: ${fmtNum(r.new_balance)}`);
      state.adjustTarget = "";
      renderBalance();
    } catch (err) { toast(err.message, "err"); btn.disabled = false; }
  });
}
/* ---------- 3. Заявки на вывод ---------- */
async function renderWithdrawals() {
  const { data } = await fetchWithdrawals();
  view.innerHTML = `<h2>Заявки на вывод</h2>
    <p class="muted">Подтверждайте только после фактической отправки USDT из кошелька проекта.</p>
    ${tableHTML(["Дата", "Пользователь", "Сумма", "Кошелёк", "Действия"], data, (t) => `<tr>
      <td>${fmtDate(t.created_at)}</td>
      <td>${esc(t.profiles?.nickname ?? "—")} (${esc(t.profiles?.telegram_id ?? "")})</td>
      <td>${fmtNum(Math.abs(t.amount))} ${esc(t.currency.toUpperCase())}</td>
      <td class="mono">${esc(t.meta?.wallet ?? "—")}</td>
      <td class="actions">
        <button class="btn btn--ok" data-ok="${esc(t.id)}" type="button">Подтвердить</button>
        <button class="btn btn--danger" data-no="${esc(t.id)}" type="button">Отклонить</button>
      </td></tr>`, "Нет заявок в ожидании")}
    <button class="btn" id="wd-refresh" type="button">Обновить</button>`;

  document.getElementById("wd-refresh").onclick = () => openTab("withdrawals");
  view.querySelectorAll("[data-ok]").forEach((b) => (b.onclick = async () => {
    const hash = await promptModal("Подтверждение вывода", "Вставьте tx_hash отправленного перевода", "tx_hash");
    if (!hash) return;
    try { await rpc("admin_review_withdrawal", { p_tx_id: b.dataset.ok, p_approve: true, p_tx_hash: hash }); toast("Вывод подтверждён"); renderWithdrawals(); }
    catch (e) { toast(e.message, "err"); }
  }));
  view.querySelectorAll("[data-no]").forEach((b) => (b.onclick = async () => {
    if (!(await confirmModal("Отклонить заявку?", "Зарезервированная сумма вернётся пользователю."))) return;
    try { await rpc("admin_review_withdrawal", { p_tx_id: b.dataset.no, p_approve: false, p_tx_hash: null }); toast("Заявка отклонена"); renderWithdrawals(); }
    catch (e) { toast(e.message, "err"); }
  }));
}

/* ---------- 4. Управление играми ---------- */
async function renderGames() {
  const { data } = await fetchGames();
  view.innerHTML = `<h2>Игры</h2>
    ${tableHTML(["Игра", "Slug", "Режим", "Ставки", "Включена"], data, (g) => `<tr>
      <td>${esc(g.title)}</td><td class="mono">${esc(g.slug)}</td><td>${esc(g.mode)}</td>
      <td>${esc(g.config?.min_bet ?? 1)}–${esc(g.config?.max_bet ?? 100)} ★</td>
      <td><label class="switch"><input type="checkbox" data-game="${esc(g.id)}" ${g.is_enabled ? "checked" : ""}><span></span></label></td>
    </tr>`)}`;

  view.querySelectorAll("[data-game]").forEach((cb) => (cb.onchange = async () => {
    try { await setGameEnabled(cb.dataset.game, cb.checked); toast(`${cb.checked ? "Включено" : "Выключено"}`); }
    catch (e) { cb.checked = !cb.checked; toast(e.message, "err"); } // откат чекбокса при ошибке
  }));
}

/* ---------- 5. История ставок ---------- */
async function renderBets() {
  const [{ data, total }, games] = await Promise.all([fetchBets(state.bets), fetchGames()]);
  view.innerHTML = `<h2>История ставок</h2>
    <div class="filters">
      <input id="f-tg" class="input" type="text" inputmode="numeric" placeholder="telegram_id" value="${esc(state.bets.telegram)}">
      <select id="f-game" class="input"><option value="">Все игры</option>
        ${games.data.map((g) => `<option value="${esc(g.slug)}" ${state.bets.game === g.slug ? "selected" : ""}>${esc(g.title)}</option>`).join("")}
      </select>
      <input id="f-from" class="input" type="date" value="${esc(state.bets.from)}">
      <input id="f-to" class="input" type="date" value="${esc(state.bets.to)}">
      <button class="btn btn--primary" id="f-apply" type="button">Применить</button>
    </div>
    ${tableHTML(["Дата", "Пользователь", "Игра", "Ставка", "×", "Выплата", "Статус"], data, (b) => `<tr>
      <td>${fmtDate(b.created_at)}</td>
      <td>${esc(b.profiles?.nickname ?? "—")} (${esc(b.profiles?.telegram_id ?? "")})</td>
      <td>${esc(b.game_sessions?.games?.title ?? "—")}</td>
      <td>${fmtNum(b.amount)} ${esc(b.currency)}</td><td>${esc(b.odds)}</td>
      <td>${fmtNum(b.payout)}</td><td><span class="badge badge--${esc(b.status)}">${esc(b.status)}</span></td>
    </tr>`)}
    ${pagerHTML(state.bets.page, total, PAGE_SIZE)}`;

  document.getElementById("f-apply").onclick = () => {
    state.bets = {
      telegram: document.getElementById("f-tg").value.trim(),
      game: document.getElementById("f-game").value,
      from: document.getElementById("f-from").value,
      to: document.getElementById("f-to").value,
      page: 0,
    };
    renderBets();
  };
  view.querySelectorAll("[data-page]").forEach((b) => (b.onclick = () => {
    state.bets.page += b.dataset.page === "next" ? 1 : -1; renderBets();
  }));
}
/* ---------- 6. Рассылка ---------- */
async function renderBroadcast() {
  const { data } = await fetchBroadcasts();
  view.innerHTML = `<h2>Рассылка</h2>
    <form id="bc-form" class="form">
      <textarea id="bc-text" class="input" rows="4" maxlength="4096" placeholder="Текст сообщения (plain text, до 4096 символов)" required></textarea>
      <div class="filters">
        <select id="bc-seg" class="input">
          <option value="all">Все пользователи</option>
          <option value="balance_gt">Баланс Stars &gt; порога</option>
          <option value="usdt_gt">Баланс USDT &gt; порога</option>
          <option value="active_7d">Играли за 7 дней</option>
        </select>
        <input id="bc-val" class="input" type="number" step="0.01" value="0" placeholder="Порог">
        <button class="btn btn--primary" type="submit">Отправить</button>
        <button class="btn btn--ghost" id="bc-stop" type="button" hidden>Остановить</button>
      </div>
      <p class="muted" id="bc-progress"></p>
    </form>
    <h3>Последние рассылки</h3>
    ${tableHTML(["Дата", "Текст", "Сегмент", "Всего", "Отправлено", "Ошибок", "Статус"], data, (b) => `<tr>
      <td>${fmtDate(b.created_at)}</td><td>${esc(b.message.slice(0, 60))}${b.message.length > 60 ? "…" : ""}</td>
      <td class="mono">${esc(JSON.stringify(b.segment))}</td>
      <td>${esc(b.total)}</td><td>${esc(b.sent)}</td><td>${esc(b.failed)}</td>
      <td>${esc(b.status)}</td></tr>`, "Рассылок пока не было")}`;

  const progress = document.getElementById("bc-progress");
  const stopBtn = document.getElementById("bc-stop");
  stopBtn.onclick = () => { state.stopBroadcast = true; stopBtn.hidden = true; };

  document.getElementById("bc-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = document.getElementById("bc-text").value.trim();
    const seg = document.getElementById("bc-seg").value;
    if (!text) return;
    if (!(await confirmModal("Запустить рассылку?", "Сообщения уйдут выбранному сегменту через бота."))) return;

    const submitBtn = e.target.querySelector("button[type=submit]");
    submitBtn.disabled = true; stopBtn.hidden = false; state.stopBroadcast = false;
    try {
      const { id, total } = await rpc("admin_create_broadcast", {
        p_message: text,
        p_segment: { type: seg, value: Number(document.getElementById("bc-val").value) || 0 },
      });
      let processed = 0;
      // Батчами по 50: не упираемся в таймаут Edge Function, показываем прогресс.
      // Если закрыть вкладку — cron продолжит отправку автоматически.
      while (!state.stopBroadcast) {
        const r = await callBroadcastWorker(id, 50);
        processed = total - r.remaining;
        progress.textContent = `Отправлено ${processed} из ${total} (ошибок в батче: ${r.failed})`;
        if (r.remaining === 0) break;
      }
      toast(state.stopBroadcast ? "Остановлено (cron дозавершит)" : "Рассылка завершена");
      renderBroadcast();
    } catch (err) {
      toast(err.message, "err");
      submitBtn.disabled = false; stopBtn.hidden = true;
    }
  });
}