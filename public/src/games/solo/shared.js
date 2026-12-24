// Общие примитивы соло-игр: панель ставки, демо-режим без ставок, canvas, rAF-твины.
export const fmt = (n) => Number(n).toLocaleString("ru-RU", { maximumFractionDigits: 2 });
export const easeOutCubic = (t) => 1 - (1 - t) ** 3;
export const easeOutBack = (t) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

export function haptic(type = "light") {
  try {
    const hf = window.Telegram?.WebApp?.HapticFeedback;
    if (!hf) return;
    if (type === "success" || type === "error" || type === "warning") {
      hf.notificationOccurred(type);
    } else {
      hf.impactOccurred(type);
    }
  } catch {}
}

function tween(ms, frame) {
  let raf = 0, stopped = false, done;
  const promise = new Promise((res) => (done = res));
  const start = performance.now();
  const tick = (now) => {
    if (stopped) return;
    const t = Math.min(1, (now - start) / ms);
    frame(t);
    if (t < 1) raf = requestAnimationFrame(tick);
    else done();
  };
  raf = requestAnimationFrame(tick);
  return { promise, cancel() { stopped = true; cancelAnimationFrame(raf); done(); } };
}

export function tweenPool() {
  const active = new Set();
  return {
    run(ms, frame) {
      const tw = tween(ms, frame);
      active.add(tw);
      tw.promise.finally(() => active.delete(tw));
      return tw.promise;
    },
    cancelAll() { for (const t of active) t.cancel(); active.clear(); },
  };
}

export function setupCanvas(canvas, size = 220) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = size * dpr;
  canvas.height = size * dpr;
  canvas.style.width = canvas.style.height = size + "px";
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);
  return { ctx, size };
}

export function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function palette() {
  const s = getComputedStyle(document.documentElement);
  const v = (name, fb) => s.getPropertyValue(name).trim() || fb;
  return {
    text: v("--text-primary", "#FFFFFF"),
    secondary: v("--text-secondary", "#8A8F9E"),
    accent: v("--accent-green", "#00E676"),
    red: v("--accent-red", "#FF4D4D"),
    blue: v("--accent-blue", "#2AABEE"),
    bg: v("--bg-card", "#16181F"),
    elevated: v("--bg-elevated", "#1E212B"),
    border: v("--border-strong", "rgba(255,255,255,0.14)"),
  };
}

export function shellHTML(title, cfg, balance, { freePlay = false } = {}) {
  return `
    <div class="game-shell">
      <div class="game__top">
        <button class="btn-back" type="button">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>
          Меню
        </button>
        ${
          freePlay
            ? `<span class="game__badge">Без ставок · Free</span>`
            : `<span class="game__balance" data-balance>★ ${fmt(balance)}</span>`
        }
      </div>

      <div class="game__header">
        <h1 class="card__title">${title}</h1>
        <p class="game__info"></p>
      </div>

      <div class="game__stage playfield">
        <canvas class="game__canvas"></canvas>
      </div>

      <div class="game__pick"></div>

      <div class="bet-panel">
        ${
          freePlay
            ? `<p class="card__hint" style="text-align:center">Тренировка и игра на интерес — баланс не расходуется</p>`
            : `
              <div class="bet__row">
                <div class="bet-input-wrap">
                  <span class="bet-input-wrap__icon">★</span>
                  <input class="bet-input bet__amount" type="number" inputmode="numeric" step="1"
                         min="${cfg.min_bet}" max="${cfg.max_bet}" value="${cfg.min_bet}">
                </div>
                <div class="bet__chips">
                  <button class="chip" data-q="min" type="button">MIN</button>
                  <button class="chip" data-q="half" type="button">½</button>
                  <button class="chip" data-q="x2" type="button">×2</button>
                  <button class="chip" data-q="max" type="button">MAX</button>
                </div>
              </div>
              <p class="card__hint bet__meta">Ставка ${cfg.min_bet}–${cfg.max_bet} ★ · комиссия ${(cfg.commission * 100).toFixed(0)}%</p>
            `
        }
        <p class="error bet__error"></p>
        <button class="btn bet__go" type="button">${freePlay ? "Играть" : "Сделать ставку"}</button>
      </div>

      <div class="game__result"></div>
    </div>`;
}

export function bindShell(root, cfg, { onBack, freePlay = false }) {
  root.querySelector(".btn-back").addEventListener("click", () => {
    haptic("light");
    onBack();
  });

  const amount = root.querySelector(".bet__amount");
  const go = root.querySelector(".bet__go");
  const err = root.querySelector(".bet__error");
  const stage = root.querySelector(".game__stage");
  const chips = [...root.querySelectorAll(".chip")];
  const clamp = (v) => Math.max(cfg.min_bet, Math.min(cfg.max_bet, Math.floor(v) || cfg.min_bet));

  chips.forEach((c) =>
    c.addEventListener("click", () => {
      haptic("light");
      const q = c.dataset.q;
      const cur = Number(amount.value) || cfg.min_bet;
      if (q === "min") amount.value = cfg.min_bet;
      else if (q === "max") amount.value = cfg.max_bet;
      else if (q === "half") amount.value = clamp(cur / 2);
      else if (q === "x2") amount.value = clamp(cur * 2);
    })
  );

  return {
    pickRoot: root.querySelector(".game__pick"),
    canvas: root.querySelector(".game__canvas"),
    stage,
    amount: () => (freePlay ? 0 : Math.floor(Number(amount?.value ?? 0))),
    validAmount() {
      if (freePlay) return true;
      const v = this.amount();
      return Number.isInteger(v) && v >= cfg.min_bet && v <= cfg.max_bet;
    },
    error: (m) => (err.textContent = m ?? ""),
    info: (t) => (root.querySelector(".game__info").textContent = t),
    setOutcome(state) {
      stage.classList.remove("playfield--win", "playfield--lose");
      if (state === "win") stage.classList.add("playfield--win");
      if (state === "lose") stage.classList.add("playfield--lose");
    },
    result: (html) => (root.querySelector(".game__result").innerHTML = html),
    setGoText: (t) => (go.textContent = t),
    onGo: (fn) => go.addEventListener("click", fn),
    busy(on) {
      go.disabled = on;
      if (amount) amount.disabled = on;
      chips.forEach((c) => (c.disabled = on));
      root.querySelectorAll(".game__pick button, .game__pick input").forEach((b) => (b.disabled = on));
    },
  };
}

export function resultHTML(win, payout, { freePlay = false, tie = false } = {}) {
  const label = tie
    ? (freePlay ? "Ничья — попробуй ещё" : "Ничья — ставка возвращена")
    : freePlay
      ? win ? "Победа! Отличный ход" : "Мимо! Попробуй ещё"
      : win ? `Выигрыш +${fmt(payout)} ★` : "Не повезло";

  const cls = tie ? "" : (win ? "is-win" : "is-lose");
  return `
    <div class="result-banner ${cls}">
      <span class="game__verdict">${label}</span>
      <button class="btn-pill btn-pill--accept game__retry" type="button">Ещё раз</button>
    </div>`;
}

export function gameConfig(game) {
  return {
    min_bet: Number(game.config?.min_bet ?? 1),
    max_bet: Number(game.config?.max_bet ?? 100),
    commission: Number(game.config?.commission ?? 0.05),
    mines_count: Number(game.config?.mines_count ?? 3),
  };
}