// Монетка: орёл/решка, ×2·(1−комиссия). Анимация — сплющивание эллипса (flip).
import {
  shellHTML, bindShell, setupCanvas, tweenPool, easeOutCubic, resultHTML, gameConfig,
} from "./shared.js";

export function mount({ root, game, balance, api, setBalance, onBack }) {
  const cfg = gameConfig(game);
  root.innerHTML = shellHTML(game.title, cfg, balance);
  const ui = bindShell(root, cfg, { onBack });
  const pool = tweenPool();
  const { ctx: c, size } = setupCanvas(ui.canvas);

  let pick = null, busy = false, destroyed = false, liveSession = null;

  ui.pickRoot.innerHTML = `<div class="pick-grid">
    <button class="pick-btn pick-btn--wide" data-v="heads" type="button">Орёл</button>
    <button class="pick-btn pick-btn--wide" data-v="tails" type="button">Решка</button>
  </div>`;
  ui.info(`Выплата ×${(2 * (1 - cfg.commission)).toFixed(2)}`);

  ui.pickRoot.addEventListener("click", (e) => {
    const btn = e.target.closest(".pick-btn");
    if (!btn || busy) return;
    ui.pickRoot.querySelectorAll(".pick-btn").forEach((b) => b.classList.remove("is-active"));
    btn.classList.add("is-active");
    pick = btn.dataset.v;
  });

  function drawByAngle(angle) {
    const cos = Math.cos(angle);
    c.clearRect(0, 0, size, size);
    c.save();
    c.translate(size / 2, size / 2);
    c.scale(1, Math.max(0.06, Math.abs(cos)));
    c.beginPath(); c.arc(0, 0, 90, 0, Math.PI * 2);
    c.fillStyle = "#f5b301"; c.fill();
    c.lineWidth = 8; c.strokeStyle = "#c98a00"; c.stroke();
    c.fillStyle = "#7a5200";
    c.font = "bold 46px system-ui"; c.textAlign = "center"; c.textBaseline = "middle";
    c.fillText(cos >= 0 ? "★" : "Р", 0, 2);
    c.restore();
  }
  drawByAngle(0);

  async function play() {
    if (busy) return;
    if (!pick) return ui.error("Выберите орла или решку");
    if (!ui.validAmount()) return ui.error(`Ставка ${cfg.min_bet}–${cfg.max_bet} ★`);
    busy = true; ui.busy(true); ui.error(""); ui.result("");
    try {
      const placed = await api.placeBet("coin", ui.amount(), pick);
      if (destroyed) return;
      liveSession = placed.session_id;
      setBalance(placed.balance);

      await pool.run(800, (t) => drawByAngle(easeOutCubic(t) * Math.PI * 8));
      const fin = await api.finishBet(liveSession, "play");
      liveSession = null;
      setBalance(fin.balance);
      if (destroyed) return;

      const extra = fin.result.flip === "tails" ? 1 : 0;
      await pool.run(400, (t) => drawByAngle(Math.PI * (8 + easeOutCubic(t) * extra)));
      if (destroyed) return;
      ui.info(`Выпало: ${fin.result.flip === "heads" ? "орёл" : "решка"}`);
      ui.result(resultHTML(fin.win, fin.payout));
      root.querySelector(".game__retry").addEventListener("click", () => { ui.result(""); drawByAngle(0); });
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