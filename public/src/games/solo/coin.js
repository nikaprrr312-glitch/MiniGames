// Монетка: орёл/решка, ×2·(1−комиссия). Поддерживает ставки и Free-режим.
import {
  shellHTML, bindShell, setupCanvas, palette, tweenPool,
  easeOutCubic, resultHTML, gameConfig, haptic,
} from "./shared.js";

export function mount({ root, game, balance, api, setBalance, onBack, freePlay = false }) {
  const cfg = gameConfig(game);
  root.innerHTML = shellHTML(game.title, cfg, balance, { freePlay });
  const ui = bindShell(root, cfg, { onBack, freePlay });
  const pool = tweenPool();
  const { ctx: c, size } = setupCanvas(ui.canvas, 220);

  let pick = null, busy = false, destroyed = false, liveSession = null;

  ui.pickRoot.innerHTML = `<div class="pick-grid">
    <button class="pick-btn pick-btn--wide" data-v="heads" type="button">★ Орёл</button>
    <button class="pick-btn pick-btn--wide" data-v="tails" type="button">Р Решка</button>
  </div>`;
  ui.info(freePlay ? "Выберите сторону монеты" : `Выплата ×${(2 * (1 - cfg.commission)).toFixed(2)}`);

  ui.pickRoot.addEventListener("click", (e) => {
    const btn = e.target.closest(".pick-btn");
    if (!btn || busy) return;
    haptic("light");
    ui.setOutcome(null);
    ui.result("");
    ui.pickRoot.querySelectorAll(".pick-btn").forEach((b) => b.classList.remove("is-active"));
    btn.classList.add("is-active");
    pick = btn.dataset.v;
  });

  function drawByAngle(angle, glow = null) {
    const cos = Math.cos(angle);
    const isHeads = cos >= 0;
    c.clearRect(0, 0, size, size);
    c.save();
    c.translate(size / 2, size / 2);
    c.scale(1, Math.max(0.08, Math.abs(cos)));

    if (glow) {
      c.shadowColor = glow;
      c.shadowBlur = 24;
    }

    c.beginPath();
    c.arc(0, 0, 76, 0, Math.PI * 2);
    c.fillStyle = isHeads ? "#F5B301" : "#2AABEE";
    c.fill();
    c.shadowBlur = 0;

    c.lineWidth = 6;
    c.strokeStyle = glow || (isHeads ? "#C98A00" : "#1B7FB8");
    c.stroke();

    c.fillStyle = isHeads ? "#4A3200" : "#FFFFFF";
    c.font = "800 44px system-ui";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText(isHeads ? "★" : "Р", 0, 2);
    c.restore();
  }
  drawByAngle(0);

  async function play() {
    if (busy) return;
    if (!pick) { haptic("warning"); return ui.error("Выберите орла или решку"); }
    if (!ui.validAmount()) { haptic("warning"); return ui.error(`Ставка ${cfg.min_bet}–${cfg.max_bet} ★`); }

    busy = true; ui.busy(true); ui.error(""); ui.result(""); ui.setOutcome(null);
    haptic("medium");

    try {
      let flip, win, payout = 0;

      if (freePlay) {
        await pool.run(750, (t) => drawByAngle(easeOutCubic(t) * Math.PI * 8));
        flip = Math.random() < 0.5 ? "heads" : "tails";
        win = flip === pick;
      } else {
        const placed = await api.placeBet("coin", ui.amount(), pick);
        if (destroyed) return;
        liveSession = placed.session_id;
        setBalance(placed.balance);

        await pool.run(750, (t) => drawByAngle(easeOutCubic(t) * Math.PI * 8));
        const fin = await api.finishBet(liveSession, "play");
        liveSession = null;
        setBalance(fin.balance);
        if (destroyed) return;

        flip = fin.result.flip;
        win = fin.win;
        payout = fin.payout;
      }

      const colors = palette();
      const glow = win ? colors.accent : colors.red;
      const extra = flip === "tails" ? 1 : 0;

      await pool.run(380, (t) => drawByAngle(Math.PI * (8 + easeOutCubic(t) * extra), glow));
      if (destroyed) return;

      haptic(win ? "success" : "error");
      ui.setOutcome(win ? "win" : "lose");
      ui.info(`Выпало: ${flip === "heads" ? "Орёл ★" : "Решка Р"}`);
      ui.result(resultHTML(win, payout, { freePlay }));
      root.querySelector(".game__retry")?.addEventListener("click", () => {
        haptic("light");
        ui.result("");
        ui.setOutcome(null);
        drawByAngle(0);
      });
    } catch (e) {
      if (!destroyed) { haptic("error"); ui.error(e.message); }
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
