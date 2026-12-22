// Платежи: Stars (openInvoice), USDT (TON Connect + адрес/QR/memo), вывод, история.
// КОМПЛАЕНС: USDT идёт на balance_usdt (крипто-кошелёк, только вывод),
// игровой баланс balance пополняется ТОЛЬКО Stars.
// Зависимости (официальные/бесплатные): npm i @tonconnect/ui @ton/core qrcode
import { TonConnectUI } from "@tonconnect/ui";
import { beginCell, Address, toNano } from "@ton/core";
import QRCode from "qrcode";

const URL = import.meta.env.VITE_SUPABASE_URL;
const ANON = import.meta.env.VITE_SUPABASE_ANON_KEY;
const tg = window.Telegram?.WebApp;
let tonUI = null; // singleton TON Connect

export function mount({ root, profile, setBalance, onBack, getToken, reauth }) {
  let usdtBalance = 0, unsubStatus = null, destroyed = false;

  async function edge(action, body = {}, retried = false) {
    const res = await fetch(`${URL}/functions/v1/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` },
      body: JSON.stringify({ action, ...body }),
    });
    if (res.status === 401 && !retried) { await reauth(); return edge(action, body, true); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const map = { insufficient_usdt: "Недостаточно USDT", bad_wallet: "Некорректный TON-адрес", bad_amount: "Некорректная сумма" };
      throw new Error(map[data.error] ?? `Ошибка (${res.status})`);
    }
    return data;
  }

  async function refreshBalances() {
    const res = await fetch(`${URL}/rest/v1/profiles?id=eq.${profile.id}&select=balance,balance_usdt`, {
      headers: { apikey: ANON, Authorization: `Bearer ${getToken()}` },
    });
    if (res.ok) {
      const [p] = await res.json();
      if (p) { setBalance(p.balance); usdtBalance = Number(p.balance_usdt); render(); }
    }
  }

  async function loadHistory() {
    const res = await fetch(`${URL}/rest/v1/transactions?user_id=eq.${profile.id}&select=type,amount,currency,status,created_at&order=created_at.desc&limit=15`, {
      headers: { apikey: ANON, Authorization: `Bearer ${getToken()}` },
    });
    return res.ok ? res.json() : [];
  }

  /* ---------- Stars ---------- */
  async function topUpStars() {
    const amount = Math.floor(Number(root.querySelector(".stars-amount").value));
    const err = root.querySelector(".pay-error");
    err.textContent = "";
    try {
      const { invoice_link } = await edge("stars_invoice", { amount });
      if (tg?.openInvoice) {
        // Основной путь Mini App: нативный invoice-экран Telegram
        tg.openInvoice(invoice_link, async (status) => {
          if (status === "paid") { await refreshBalances(); tg?.showPopup?.({ message: "Stars зачислены!" }); }
          else if (status === "cancelled") err.textContent = "Оплата отменена";
          else if (status === "failed") err.textContent = "Оплата не прошла";
        });
      } else {
        tg?.showPopup?.({ message: `Откройте бота и отправьте: /stars ${amount}` });
      }
    } catch (e) { err.textContent = e.message; }
  }

  /* ---------- USDT ---------- */
  async function depositUsdt() {
    const amount = Number(root.querySelector(".usdt-amount").value);
    const err = root.querySelector(".pay-error");
    err.textContent = "";
    try {
      const wallet = tonUI?.account?.address ?? null;
      const intent = await edge("ton_intent", { amount, wallet });
      const box = root.querySelector(".ton-intent");
      // QR кодирует адрес проекта; memo пользователь указывает комментарием ОБЯЗАТЕЛЬНО
      const qr = await QRCode.toDataURL(`ton://transfer/${intent.project_wallet}`, { width: 180, margin: 1 });
      box.innerHTML = `
        <p class="card__hint">Отправьте <b>${intent.amount} USDT</b> (сеть TON) на адрес проекта.
        В комментарии к переводу ОБЯЗАТЕЛЬНО укажите memo — иначе платёж не сопоставится.</p>
        <img src="${qr}" alt="QR" width="180" height="180" style="display:block;margin:10px auto">
        <p class="pay-addr">${intent.project_wallet}</p>
        <p class="pay-memo">memo: <b>${intent.memo}</b></p>
        <div class="mp-controls">
          <button class="btn ton-copy" type="button">Копировать адрес</button>
          ${intent.sender_jetton_wallet && wallet ? `<button class="btn ton-send" type="button">Отправить через кошелёк</button>` : ""}
        </div>
        <p class="card__hint">Зачисление после подтверждения администратором.</p>`;
      box.querySelector(".ton-copy").addEventListener("click", () => navigator.clipboard?.writeText(intent.project_wallet));
      box.querySelector(".ton-send")?.addEventListener("click", () => sendJetton(intent, wallet));
    } catch (e) { err.textContent = e.message; }
  }

  // One-click jetton-перевод через TON Connect: memo зашивается в forward_payload,
  // пользователь не может его забыть. Тело трансфера — стандартный op 0xf8a7ea5.
  async function sendJetton(intent, wallet) {
    const err = root.querySelector(".pay-error");
    try {
      const comment = beginCell().storeUint(0, 32).storeStringTail(intent.memo).endCell();
      const body = beginCell()
        .storeUint(0xf8a7ea5, 32)                 // op::transfer
        .storeUint(0, 64)                          // query_id
        .storeCoins(BigInt(Math.round(intent.amount * 1e6))) // сумма USDT (6 decimals)
        .storeAddress(Address.parse(intent.project_wallet))  // destination
        .storeAddress(Address.parse(wallet))       // response_destination (сдача обратно)
        .storeBit(0)                               // custom_payload = null
        .storeCoins(1n)                            // forward_ton_amount: доставка комментария
        .storeBit(1).storeRef(comment)             // forward_payload = text(memo)
        .endCell();
      await tonUI.sendTransaction({
        validUntil: Math.floor(Date.now() / 1000) + 300,
        messages: [{
          address: intent.sender_jetton_wallet,    // jetton-кошелёк отправителя
          amount: toNano("0.05").toString(),       // газ в TON
          payload: body.toBoc().toString("base64"),
        }],
      });
      tg?.showPopup?.({ message: "Перевод отправлен. Ожидайте подтверждения администратора." });
    } catch (e) { err.textContent = "Кошелёк отклонил транзакцию"; }
  }

  /* ---------- Вывод USDT ---------- */
  async function withdraw() {
    const amount = Number(root.querySelector(".wd-amount").value);
    const wallet = root.querySelector(".wd-wallet").value.trim();
    const err = root.querySelector(".pay-error");
    err.textContent = "";
    try {
      await edge("withdraw", { amount, wallet });
      tg?.showPopup?.({ message: "Заявка создана. Администратор отправит USDT вручную." });
      await refreshBalances();
    } catch (e) { err.textContent = e.message; }
  }

  /* ---------- UI ---------- */
  function render() {
    if (destroyed) return;
    root.innerHTML = `
      <div class="game__top">
        <button class="btn-back" type="button">← Меню</button>
        <span class="game__balance">★ ${Number(profile.balance).toFixed(0)} · ${usdtBalance.toFixed(2)} USDT</span>
      </div>
      <h1 class="card__title">Платежи</h1>
      <p class="error pay-error"></p>

      <p class="card__row"><b>Stars</b> — игровой баланс</p>
      <div class="bet__row">
        <input class="field stars-amount" type="number" min="1" max="10000" value="100">
        <button class="btn stars-go" type="button" style="flex:1;margin-top:0">Пополнить Stars</button>
      </div>

      <p class="card__row" style="margin-top:16px"><b>USDT (TON)</b> — крипто-кошелёк, только вывод</p>
      <div id="ton-connect-btn"></div>
      <div class="bet__row" style="margin-top:8px">
        <input class="field usdt-amount" type="number" min="1" step="0.01" value="10">
        <button class="btn usdt-go" type="button" style="flex:1;margin-top:0">Пополнить USDT</button>
      </div>
      <div class="ton-intent"></div>

      <p class="card__row" style="margin-top:16px"><b>Вывод USDT</b> (Stars не выводятся)</p>
      <input class="field wd-amount" type="number" min="0.01" step="0.01" placeholder="Сумма USDT">
      <input class="field wd-wallet" type="text" placeholder="TON-адрес получателя" style="margin-top:8px" value="${tonUI?.account?.address ?? ""}">
      <button class="btn wd-go" type="button">Создать заявку</button>

      <p class="card__row" style="margin-top:16px"><b>История</b></p>
      <div class="pay-history card__hint">Загрузка…</div>`;

    root.querySelector(".btn-back").addEventListener("click", onBack);
    root.querySelector(".stars-go").addEventListener("click", topUpStars);
    root.querySelector(".usdt-go").addEventListener("click", depositUsdt);
    root.querySelector(".wd-go").addEventListener("click", withdraw);

    // TON Connect: официальный UI, кнопка рендерится в #ton-connect-btn
    if (!tonUI) {
      tonUI = new TonConnectUI({
        manifestUrl: `${location.origin}/tonconnect-manifest.json`,
        buttonRootId: "ton-connect-btn",
      });
    } else {
      tonUI.uiOptions = { buttonRootId: "ton-connect-btn" };
    }
    unsubStatus?.();
    unsubStatus = tonUI.onStatusChange((w) => {
      const wd = root.querySelector(".wd-wallet");
      if (wd && w?.address) wd.value = w.address; // автоподстановка адреса для вывода
    });

    loadHistory().then((rows) => {
      const el = root.querySelector(".pay-history");
      if (!el || destroyed) return;
      el.innerHTML = rows.length
        ? rows.map((t) => `<div>${t.created_at.slice(0, 16).replace("T", " ")} · ${t.type} · ${Number(t.amount)} ${t.currency} · ${t.status}</div>`).join("")
        : "Операций пока нет";
    });
  }

  render();
  refreshBalances();

  return {
    destroy() { destroyed = true; unsubStatus?.(); },
  };
}
