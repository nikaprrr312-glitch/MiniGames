// Реалтайм-мультиплеер (1vs1 и дуо-мины) на чистом JS.
// Транспорт — Supabase Realtime Broadcast через нативный WebSocket
// (протокол Phoenix Channels реализован вручную, без библиотек).
//
// Подключение из main.js:
//   import * as multiplayer from "./games/multiplayer.js";
//   multiplayer.mount({
//     root: card, game, mode: "multi" | "duo", profileId: profile.id,
//     balance: profile.balance, setBalance, onBack: showMenu,
//     getToken: () => session.token, reauth: authenticate,
//   });
import { setupCanvas, palette, roundRectPath, fmt } from "./solo/shared.js";

const URL = import.meta.env.VITE_SUPABASE_URL;
const ANON = import.meta.env.VITE_SUPABASE_ANON_KEY;

/* ================= Минимальный Phoenix-клиент Supabase Realtime ================= */
class RealtimeChannel {
  constructor({ topic, getToken, onEvent, onStatus }) {
    Object.assign(this, { topic, getToken, onEvent, onStatus });
    this.ws = null; this.ref = 0; this.joinRef = null;
    this.closed = false; this.attempt = 0; this.hb = 0; this.timer = 0;
  }
  start() { this.closed = false; this.connect(); }

  async connect() {
    if (this.closed) return;
    this.onStatus(this.attempt ? "reconnecting" : "connecting");
    let token;
    try { token = await this.getToken(); } catch { this.scheduleReconnect(); return; }

    const ws = new WebSocket(`${URL.replace(/^http/, "ws")}/realtime/v1/websocket?apikey=${ANON}&vsn=1.0.0`);
    this.ws = ws;

    ws.onopen = () => {
      this.joinRef = String(++this.ref);
      ws.send(JSON.stringify({
        topic: `realtime:${this.topic}`, event: "phx_join", ref: this.joinRef, join_ref: this.joinRef,
        payload: {
          config: { broadcast: { ack: false, self: false }, presence: { enabled: false }, private: true },
          access_token: token,
        },
      }));
    };
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.event === "phx_reply" && msg.ref === this.joinRef) {
        if (msg.payload.status === "ok") { this.attempt = 0; this.onStatus("live"); this.startHeartbeat(); }
        else ws.close();
      } else if (msg.event === "broadcast") {
        this.onEvent(msg.payload.event, msg.payload.payload);
      }
    };
    ws.onclose = () => { this.stopHeartbeat(); if (!this.closed) this.scheduleReconnect(); };
    ws.onerror = () => ws.close();
  }

  scheduleReconnect() {
    const delay = Math.min(15000, 1000 * 2 ** this.attempt++) + Math.random() * 300;
    this.onStatus("reconnecting");
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.connect(), delay);
  }
  startHeartbeat() {
    this.stopHeartbeat();
    this.hb = setInterval(() => {
      if (this.ws?.readyState === 1) {
        this.ws.send(JSON.stringify({ topic: "phoenix", event: "heartbeat", payload: {}, ref: String(++this.ref) }));
      }
    }, 25000);
  }
  stopHeartbeat() { clearInterval(this.hb); }
  close() { this.closed = true; clearTimeout(this.timer); this.stopHeartbeat(); try { this.ws?.close(); } catch { /* уже закрыт */ } }
}

/* ================= .mount ================= */
export function mount({ root, game, mode, profileId, balance, setBalance, onBack, getToken, reauth }) {
  const cfg = {
    min_bet: Number(game.config?.min_bet ?? 1),
    max_bet: Number(game.config?.max_bet ?? 100),
    commission: Number(game.config?.commission ?? 0.05),
    mines_count: Number(game.config?.mines_count ?? 3),
  };
  const slug = game.slug;
  const duo = mode === "duo";

  let phase = "setup";            // setup → queue → play → done
  let sessionId = null, latest = null, opponent = null;
  let userChannel = null, sessionChannel = null;
  let pollTimer = 0, clockTimer = 0, timeoutSentFor = 0, destroyed = false;

  async function freshToken() {
    const t = getToken();
    try {
      const exp = JSON.parse(atob(t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).exp;
      if (exp * 1000 < Date.now() + 60000) await reauth();
    } catch { await reauth(); }
    return getToken();
  }

  async function edge(name, body, retried = false) {
    const res = await fetch(`${URL}/functions/v1/${name}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` },
      body: JSON.stringify(body),
    });
    if (res.status === 401 && !retried) { await reauth(); return edge(name, body, true); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const map = {
        insufficient_balance: "Недостаточно Stars", bet_out_of_range: "Ставка вне диапазона",
        not_your_turn: "Сейчас ход соперника", already_moved: "Вы уже походили",
        bad_cell: "Клетка недоступна", duo_only_mines: "Дуо доступно только для мин",
      };
      throw new Error(map[data.error] ?? `Ошибка сервера (${res.status})`);
    }
    return data;
  }

  async function resync() {
    const res = await fetch(`${URL}/rest/v1/game_sessions?id=eq.${sessionId}&select=result,status,player1_id,player2_id`, {
      headers: { apikey: ANON, Authorization: `Bearer ${getToken()}` },
    });
    if (res.ok) {
      const [s] = await res.json();
      if (s?.result) applyState(s.result);
    }
  }

  async function refreshBalance() {
    const res = await fetch(`${URL}/rest/v1/profiles?id=eq.${profileId}&select=balance`, {
      headers: { apikey: ANON, Authorization: `Bearer ${getToken()}` },
    });
    if (res.ok) { const [p] = await res.json(); if (p) setBalance(p.balance); }
  }

  /* ---------- экраны ---------- */
  const style = document.createElement("style");
  style.textContent = `
    .mp-status{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px}
    .mp-dot{font-size:12px;color:var(--tg-theme-hint-color,#8e8e93)}
    .mp-dot.is-live{color:#22a06b}.mp-dot.is-bad{color:var(--tg-theme-destructive-text-color,#e53935)}
    .mp-controls{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
    .mp-controls .btn{flex:1;margin-top:0}
    .mp-timer{font-variant-numeric:tabular-nums;font-weight:600}
    .mp-spinner{width:28px;height:28px;margin:16px auto;border-radius:50%;
      border:3px solid var(--tg-theme-hint-color,#ccc);border-top-color:var(--tg-theme-button-color,#2481cc);
      animation:mp-spin 0.9s linear infinite}
    @keyframes mp-spin{to{transform:rotate(360deg)}}`;
  document.head.appendChild(style);

  function baseShell(inner) {
    root.innerHTML = `
      <div class="game__top">
        <button class="btn-back" type="button">← Меню</button>
        <span class="game__balance" data-balance>★ ${fmt(balance)}</span>
      </div>
      <h1 class="card__title">${game.title} · ${duo ? "дуо" : "1vs1"}</h1>
      ${inner}`;
    root.querySelector(".btn-back").addEventListener("click", onBack);
  }

  function renderSetup() {
    phase = "setup";
    baseShell(`
      <p class="card__hint">${duo ? "Кооперативные мины: общий множитель, ходы по очереди. Забрать может игрок, чей сейчас ход." : "Оба ставят одинаковую сумму. Победитель забирает банк минус комиссия."}</p>
      <div class="bet__row" style="margin-top:12px">
        <input class="field mp-amount" type="number" inputmode="numeric" step="1" min="${cfg.min_bet}" max="${cfg.max_bet}" value="${cfg.min_bet}">
      </div>
      <p class="card__hint">Ставка ${cfg.min_bet}–${cfg.max_bet} ★</p>
      <p class="error mp-error"></p>
      <button class="btn mp-find" type="button">${duo ? "Найти напарника" : "Играть 1vs1"}</button>`);
    root.querySelector(".mp-find").addEventListener("click", findMatch);
  }

  function renderQueue() {
    phase = "queue";
    baseShell(`
      <div class="mp-spinner"></div>
      <p class="card__hint" style="text-align:center">Ищем соперника с той же ставкой…</p>
      <button class="btn mp-cancel" type="button">Отменить поиск</button>`);
    root.querySelector(".mp-cancel").addEventListener("click", () => {
      edge("find-match", { action: "cancel" }).catch(() => {});
      renderSetup();
      stopQueue();
    });
  }

  function renderPlay() {
    phase = "play";
    baseShell(`
      <div class="mp-status">
        <span class="mp-dot" id="mp-conn">подключение…</span>
        <span class="mp-timer" id="mp-clock"></span>
      </div>
      <p class="card__hint" id="mp-turn"></p>
      <div class="game__stage"><canvas class="game__canvas"></canvas></div>
      <div class="mp-controls" id="mp-controls"></div>
      <p class="error mp-error"></p>
      <div class="game__result" id="mp-result"></div>`);
    const { ctx, size } = setupCanvas(root.querySelector(".game__canvas"));
    draw.ctx = ctx; draw.size = size; draw.colors = palette();
    if (slug === "mines") {
      root.querySelector(".game__canvas").addEventListener("click", (e) => {
        if (!latest || latest.phase !== "playing" || latest.turn !== profileId) return;
        const CELL = (draw.size - 36) / 5;
        const col = Math.floor((e.offsetX - 6) / (CELL + 6));
        const row = Math.floor((e.offsetY - 6) / (CELL + 6));
        if (col >= 0 && col < 5 && row >= 0 && row < 5) submit({ cell: row * 5 + col });
      });
    }
    renderControls();
    startClock();
    draw();
  }

  /* ---------- матчмейкинг ---------- */
  async function findMatch() {
    const amount = Math.floor(Number(root.querySelector(".mp-amount")?.value));
    if (!Number.isInteger(amount) || amount < cfg.min_bet || amount > cfg.max_bet) {
      root.querySelector(".mp-error").textContent = `Ставка ${cfg.min_bet}–${cfg.max_bet} ★`;
      return;
    }
    try {
      const res = await edge("find-match", { slug, amount, mode });
      if (res.status === "matched") return joinSession(res);
      renderQueue();
      userChannel = new RealtimeChannel({
        topic: `user:${profileId}`, getToken: freshToken,
        onEvent: (ev, payload) => { if (ev === "matched") joinSession({ session_id: payload.session_id }); },
        onStatus: () => {},
      });
      userChannel.start();
      pollTimer = setInterval(async () => {
        try {
          const r = await edge("find-match", { slug, amount, mode });
          if (r.status === "matched") joinSession(r);
        } catch { /* следующий poll повторит */ }
      }, 4000);
    } catch (e) {
      root.querySelector(".mp-error").textContent = e.message;
    }
  }

  function stopQueue() { clearInterval(pollTimer); userChannel?.close(); userChannel = null; }

  let joining = false;
  async function joinSession(res) {
    if (joining || sessionId) return;
    joining = true;
    stopQueue();
    sessionId = res.session_id;
    opponent = res.opponent ?? null;
    if (res.balance !== undefined) setBalance(res.balance);
    renderPlay();
    sessionChannel = new RealtimeChannel({
      topic: `session:${sessionId}`, getToken: freshToken,
      onEvent: (ev, payload) => { if (ev === "state") applyState(payload); },
      onStatus: (st) => {
        const el = root.querySelector("#mp-conn");
        if (!el) return;
        el.textContent = st === "live" ? "● онлайн" : st === "reconnecting" ? "переподключение…" : "подключение…";
        el.className = `mp-dot ${st === "live" ? "is-live" : "is-bad"}`;
        if (st === "live") resync();
      },
    });
    sessionChannel.start();
    if (res.state) applyState(res.state);
    joining = false;
  }

  /* ---------- ходы ---------- */
  async function submit(move) {
    try {
      root.querySelector(".mp-error").textContent = "";
      const res = await edge("submit-move", { session_id: sessionId, action: "move", move });
      applyState(res.state);
    } catch (e) {
      const el = root.querySelector(".mp-error");
      if (el) el.textContent = e.message;
    }
  }

  function renderControls() {
    const box = root.querySelector("#mp-controls");
    if (!box) return;
    if (slug === "dice") box.innerHTML = `<button class="btn mp-roll" type="button">Бросить кубик</button>`;
    else if (slug === "coin") box.innerHTML = `<button class="btn" data-pick="heads" type="button">Орёл</button><button class="btn" data-pick="tails" type="button">Решка</button>`;
    else if (slug === "guess") box.innerHTML = `<input class="field mp-guess" type="number" min="1" max="100" placeholder="1–100" style="flex:1"><button class="btn mp-guess-go" type="button">Назвать</button>`;
    else box.innerHTML = duo ? `<button class="btn mp-cashout" type="button" disabled>Забрать</button>` : "";
    if (!duo) box.insertAdjacentHTML("beforeend", `<button class="btn mp-forfeit" type="button" style="background:var(--tg-theme-destructive-text-color,#e53935)">Сдаться</button>`);

    box.querySelector(".mp-roll")?.addEventListener("click", () => submit({ type: "roll" }));
    box.querySelectorAll("[data-pick]").forEach((b) => b.addEventListener("click", () => submit({ pick: b.dataset.pick })));
    box.querySelector(".mp-guess-go")?.addEventListener("click", () => {
      const n = Math.floor(Number(box.querySelector(".mp-guess").value));
      if (n >= 1 && n <= 100) submit({ number: n });
    });
    box.querySelector(".mp-cashout")?.addEventListener("click", () => submit({ type: "cashout" }));
    box.querySelector(".mp-forfeit")?.addEventListener("click", () => edge("submit-move", { session_id: sessionId, action: "forfeit" }).then((r) => applyState(r.state)).catch(() => {}));
  }

  function updateControls() {
    const box = root.querySelector("#mp-controls");
    if (!box || !latest) return;
    const playing = latest.phase === "playing";
    const myTurn = slug === "mines" ? latest.turn === profileId : !latest.moved?.includes(profileId);
    box.querySelectorAll("button, input").forEach((el) => {
      if (el.classList.contains("mp-forfeit")) { el.disabled = !playing; return; }
      el.disabled = !playing || !myTurn;
    });
    const cash = box.querySelector(".mp-cashout");
    if (cash) cash.disabled = !playing || !myTurn || !latest.opened?.length;
  }

  /* ---------- состояние + таймер ---------- */
  function applyState(state) {
    if (!state || destroyed) return;
    latest = state;
    const turnEl = root.querySelector("#mp-turn");
    if (turnEl) {
      turnEl.textContent = state.phase !== "playing" ? "Матч завершён"
        : slug === "mines" ? (state.turn === profileId ? "Ваш ход — откройте клетку" : "Ход соперника…")
        : state.moved?.includes(profileId) ? "Вы походили, ждём соперника…" : "Сделайте ход";
    }
    updateControls();
    draw();
    if (state.phase === "finished" && phase !== "done") {
      phase = "done";
      clearInterval(clockTimer);
      const pay = state.payouts?.[profileId] ?? 0;
      const refund = ["tie", "timeout"].includes(state.reason) && pay > 0 && !state.winner;
      const verdict = refund ? `Ничья — ставка возвращена (+${fmt(pay)} ★)`
        : pay > 0 ? `Вы выиграли +${fmt(pay)} ★` : "Вы проиграли";
      root.querySelector("#mp-result").innerHTML = `
        <p class="game__verdict ${pay > 0 ? "is-win" : "is-lose"}">${verdict}</p>
        <button class="btn mp-again" type="button">Новый матч</button>`;
      root.querySelector(".mp-again").addEventListener("click", () => {
        sessionChannel?.close(); sessionId = null; latest = null; opponent = null;
        renderSetup();
      });
      refreshBalance();
    }
  }

  function startClock() {
    clearInterval(clockTimer);
    clockTimer = setInterval(() => {
      const el = root.querySelector("#mp-clock");
      if (!el || !latest || latest.phase !== "playing") return;
      const left = Math.max(0, Math.ceil((latest.deadline - Date.now()) / 1000));
      el.textContent = `⏱ ${left}с`;
      if (left === 0 && timeoutSentFor !== latest.deadline) {
        timeoutSentFor = latest.deadline;
        edge("submit-move", { session_id: sessionId, action: "timeout" })
          .then((r) => applyState(r.state)).catch(() => {});
      }
    }, 500);
  }

  /* ---------- отрисовка ---------- */
  function draw() {
    const { ctx: c, size, colors } = draw;
    if (!c) return;
    c.clearRect(0, 0, size, size);
    c.textAlign = "center"; c.textBaseline = "middle";
    const me = profileId, opp = latest?.picks ? Object.keys(latest.picks).find((k) => k !== me) : null;

    if (slug === "mines") {
      const CELL = (size - 36) / 5;
      for (let i = 0; i < 25; i++) {
        const x = 6 + (i % 5) * (CELL + 6), y = 6 + Math.floor(i / 5) * (CELL + 6);
        roundRectPath(c, x, y, CELL, CELL, 8);
        const open = latest?.opened?.includes(i);
        const mine = latest?.mines?.includes(i);
        c.fillStyle = open ? "rgba(34,160,107,.18)" : mine ? "rgba(229,57,53,.18)" : colors.bg;
        c.fill(); c.lineWidth = 1.5; c.strokeStyle = colors.hint; c.stroke();
        if (open || mine) {
          c.fillStyle = open ? "#22a06b" : "#e53935";
          c.font = `bold ${CELL * 0.5}px system-ui`;
          c.fillText(open ? "★" : "✦", x + CELL / 2, y + CELL / 2);
        }
      }
      if (latest?.multiplier) {
        c.fillStyle = colors.text; c.font = "bold 14px system-ui";
        c.fillText(`×${latest.multiplier}`, size / 2, size - 2);
      }
    } else if (slug === "dice") {
      const rolls = latest?.rolls ?? {};
      [[me, "Вы", size * 0.28], [opponentId(), "Соперник", size * 0.72]].forEach(([uid, label, cx]) => {
        roundRectPath(c, cx - 45, size / 2 - 45, 90, 90, 16);
        c.fillStyle = colors.bg; c.fill(); c.strokeStyle = colors.hint; c.lineWidth = 2; c.stroke();
        c.fillStyle = colors.text; c.font = "bold 40px system-ui";
        c.fillText(rolls[uid] ?? (latest?.moved?.includes(uid) ? "•" : "?"), cx, size / 2);
        c.font = "13px system-ui"; c.fillStyle = colors.hint; c.fillText(label, cx, size / 2 + 65);
      });
    } else if (slug === "coin") {
      c.beginPath(); c.arc(size / 2, size / 2, 80, 0, Math.PI * 2);
      c.fillStyle = "#f5b301"; c.fill(); c.lineWidth = 6; c.strokeStyle = "#c98a00"; c.stroke();
      c.fillStyle = "#7a5200"; c.font = "bold 40px system-ui";
      c.fillText(latest?.flip ? (latest.flip === "heads" ? "★" : "Р") : "?", size / 2, size / 2);
    } else {
      c.fillStyle = colors.text; c.font = "bold 72px system-ui";
      c.fillText(latest?.draw ?? "?", size / 2, size / 2 - 10);
      if (latest?.picks) {
        c.font = "15px system-ui"; c.fillStyle = colors.hint;
        c.fillText(`Вы: ${latest.picks[me] ?? "…"} · Соперник: ${latest.picks[opponentId()] ?? "…"}`, size / 2, size / 2 + 60);
      }
    }
  }
  function opponentId() {
    return opponent?.id ?? (latest?.moved?.find((id) => id !== profileId) || null);
  }

  renderSetup();

  return {
    destroy() {
      destroyed = true;
      stopQueue();
      clearInterval(clockTimer);
      sessionChannel?.close();
      style.remove();
      if (phase === "queue") edge("find-match", { action: "cancel" }).catch(() => {});
    },
  };
}
