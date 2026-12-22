// Кости: выбор числа (×6·(1−комиссия)) или диапазона 1–3 / 4–6 (×2·(1−комиссия)).
import {
  shellHTML, bindShell, setupCanvas, palette, roundRectPath, tweenPool,
  easeOutCubic, resultHTML, gameConfig,
} from "./shared.js";

const PIPS = {
  1: [[0, 0]],
  2: [[-1, -1], [1, 1]],
  3: [[-1, -1], [0, 0], [1, 1]],
  4: [[-1, -1], [1, -1], [-1, 1], [1, 1]],
  5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]],
  6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]],
};

export function mount({ root, game, balance, api, setBalance, onBack }) {
  const cfg = gameConfig(game);
  root.innerHTML = shellHTML(game.title, cfg, balance);
  const ui = bindShell(root, cfg, { onBack });
  const pool = tweenPool();
  const { ctx: c, size } = setupCanvas(ui.canvas);
  const colors = palette();

  let pick = null, busy = false, destroyed = false, liveSession = null;

  ui.pickRoot.innerHTML = `<div class="pick-grid">
    ${[1, 2, 3, 4, 5, 6].map((n) => `<button class="pick-btn" data-n="${n}" type="button">${n}</button>`).join("")}
    <button class="pick-btn pick-btn--wide" data-r="low" type="button">1–3</button>
    <button class="pick-btn pick-btn--wide" data-r="high" type="button">4–6</button>
  </div>`;

  ui.pickRoot.addEventListener("click", (e) => {
    const btn = e.target.closest(".pick-btn");
    if (!btn || busy) return;
    ui.pickRoot.querySelectorAll(".pick-btn").forEach((b) => b.classList.remove("is-active"));
    btn.classList.add("is-active");
    if (btn.dataset.n) {
      pick = { type: "exact", value: Number(btn.dataset.n) };
      ui.info(`Точное число · выплата ×${(6 * (1 - cfg.commission)).toFixed(2)}`);
    } else {
      pick = btn.dataset.r === "low" ? { type: "range", from: 1, to: 3 } : { type: "range", from: 4, to: 6 };
      ui.info(`Диапазон · выплата ×${(2 * (1 - cfg.commission)).toFixed(2)}`);
    }
  });

  function drawDie(face, angle = 0) {
    c.clearRect(0, 0, size, size);
    c.save();
    c.translate(size / 2, size / 2);
    c.rotate(angle);
    roundRectPath(c, -70, -70, 140, 140, 22);
    c.fillStyle = colors.bg; c.fill();
    c.lineWidth = 3; c.strokeStyle = colors.hint; c.stroke();
    c.fillStyle = colors.text;
    for (const [px, py] of PIPS[face]) {
      c.beginPath(); c.arc(px * 38, py * 38, 11, 0, Math.PI * 2); c.fill();
    }
    c.restore();
  }
  drawDie(1);

  async function play() {
    if (busy) return;
    if (!pick) return ui.error("Выберите число или диапазон");
    if (!ui.validAmount()) return ui.error(`Ставка ${cfg.min_bet}–${cfg.max_bet} ★`);
    busy = true; ui.busy(true); ui.error(""); ui.result("");
    try {
      const placed = await api.placeBet("dice", ui.amount(), pick);
      if (destroyed) return;
      liveSession = placed.session_id;
      setBalance(placed.balance);

      await pool.run(700, (t) => drawDie(1 + (Math.floor(t * 12) % 6), Math.sin(t * 20) * (1 - t) * 0.5));
      const fin = await api.finishBet(liveSession, "play");
      liveSession = null;
      setBalance(fin.balance);
      if (destroyed) return;

      const roll = fin.result.roll;
      await pool.run(350, (t) => drawDie(roll, (1 - easeOutCubic(t)) * 0.4));
      if (destroyed) return;
      ui.info(`Выпало: ${roll}`);
      ui.result(resultHTML(fin.win, fin.payout));
      root.querySelector(".game__retry").addEventListener("click", () => { ui.result(""); drawDie(1); });
    } catch (e) {
      if (!destroyed) ui.error(e.message);
    } finally {
      busy = false;
      if (!destroyed) ui.busy(false);
    }
  }
  ui.onGo(play);

  return {
    destroy() {
      destroyed = true;
      pool.cancelAll();
      if (liveSession) api.finishBet(liveSession, "play").then((r) => setBalance(r.balance)).catch(() => {});
    },
  };
}