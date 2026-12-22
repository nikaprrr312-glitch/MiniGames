// Общие примитивы соло-игр: панель ставки, canvas, лёгкие rAF-твины.
export const fmt = (n) => Number(n).toLocaleString("ru-RU", { maximumFractionDigits: 2 });
export const easeOutCubic = (t) => 1 - (1 - t) ** 3;

function tween(ms, frame) {
  let raf = 0, stopped = false, done;
  const promise = new Promise((res) => (done = res));
  const start = performance.now();
  const tick = (now) => {
    if (stopped) return;
    const t = Math.min(1, (now - start) / ms);
    frame(t); // один вызов отрисовки на кадр — 60 FPS без setInterval
    if (t < 1) raf = requestAnimationFrame(tick);
    else done();
  };
  raf = requestAnimationFrame(tick);
  return { promise, cancel() { stopped = true; cancelAnimationFrame(raf); done(); } };
}

// Пул твинов игры: при выходе («Назад») все анимации отменяются.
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

// DPR ограничен 2 — экономим fill-rate на средних Android.
export function setupCanvas(canvas, size = 260) {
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

// Цвета из темы Telegram; кэшируются на маунт (getComputedStyle каждый кадр — дорого).
export function palette() {
  const s = getComputedStyle(document.documentElement);
  const v = (name, fb) => s.getPropertyValue(name).trim() || fb;
  return {
    text: v("--tg-theme-text-color", "#111111"),
    hint: v("--tg-theme-hint-color", "#8e8e93"),
    accent: v("--tg-theme-button-color", "#2481cc"),
    bg: v("--tg-theme-bg-color", "#ffffff"),
    card: v("--tg-theme-secondary-bg-color", "#f2f3f5"),
  };
}

export function shellHTML(title, cfg, balance) {
  return `
    <div class="game__top">
      <button class="btn-back" type="button">← Меню</button>
      <span class="game__balance" data-balance>★ ${fmt(balance)}</span>
    </div>
    <h1 class="card__title">${title}</h1>
    <div class="game__pick"></div>
    <div class="game__stage"><canvas class="game__canvas"></canvas></div>
    <p class="card__hint game__info"></p>
    <div class="bet">
      <div class="bet__row">
        <input class="field bet__amount" type="number" inputmode="numeric" step="1"
               min="${cfg.min_bet}" max="${cfg.max_bet}" value="${cfg.min_bet}">
        <button class="chip" data-q="min" type="button">MIN</button>
        <button class="chip" data-q="x2" type="button">×2</button>
        <button class="chip" data-q="max" type="button">MAX</button>
      </div>
      <p class="card__hint">Ставка ${cfg.min_bet}–${cfg.max_bet} ★ · комиссия ${(cfg.commission * 100).toFixed(0)}%</p>
      <p class="error bet__error"></p>
      <button class="btn bet__go" type="button">Играть</button>
    </div>
    <div class="game__result"></div>`;
}

export function bindShell(root, cfg, { onBack }) {
  root.querySelector(".btn-back").addEventListener("click", onBack);
  const amount = root.querySelector(".bet__amount");
  const go = root.querySelector(".bet__go");
  const err = root.querySelector(".bet__error");
  const chips = [...root.querySelectorAll(".chip")];
  const clamp = (v) => Math.max(cfg.min_bet, Math.min(cfg.max_bet, Math.floor(v) || cfg.min_bet));

  chips.forEach((c) => c.addEventListener("click", () => {
    const q = c.dataset.q;
    amount.value = q === "min" ? cfg.min_bet : q === "max" ? cfg.max_bet : clamp(Number(amount.value) * 2);
  }));

  return {
    pickRoot: root.querySelector(".game__pick"),
    canvas: root.querySelector(".game__canvas"),
    amount: () => Math.floor(Number(amount.value)),
    validAmount() { const v = this.amount(); return Number.isInteger(v) && v >= cfg.min_bet && v <= cfg.max_bet; },
    error: (m) => (err.textContent = m ?? ""),
    info: (t) => (root.querySelector(".game__info").textContent = t),
    result: (html) => (root.querySelector(".game__result").innerHTML = html),
    setGoText: (t) => (go.textContent = t),
    onGo: (fn) => go.addEventListener("click", fn),
    busy(on) {
      go.disabled = on; amount.disabled = on;
      chips.forEach((c) => (c.disabled = on));
      root.querySelectorAll(".game__pick button, .game__pick input").forEach((b) => (b.disabled = on));
    },
  };
}

export function resultHTML(win, payout) {
  return `
    <p class="game__verdict ${win ? "is-win" : "is-lose"}">
      ${win ? `Выигрыш +${fmt(payout)} ★` : "Не повезло"}
    </p>
    <button class="btn game__retry" type="button">Ещё раз</button>`;
}

export function gameConfig(game) {
  return {
    min_bet: Number(game.config?.min_bet ?? 1),
    max_bet: Number(game.config?.max_bet ?? 100),
    commission: Number(game.config?.commission ?? 0.05),
    mines_count: Number(game.config?.mines_count ?? 3),
  };
}