// Угадай число 1–100: ×100·(1−комиссия). Поддерживает ставки и Free-режим.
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

  let busy = false, destroyed = false, liveSession = null;

  ui.pickRoot.innerHTML = `
    <input class="field pick-input" type="number" inputmode="numeric" min="1" max="100" step="1" placeholder="Введите число от 1 до 100">`;
  ui.info(freePlay ? "Угадайте загаданное число (1–100)" : `Выплата ×${(100 * (1 - cfg.commission)).toFixed(2)} при попадании`);
  const input = ui.pickRoot.querySelector(".pick-input");

  function drawNumber(n, scale = 1, color = null) {
    const colors = palette();
    c.clearRect(0, 0, size, size);
    c.save();
    c.translate(size / 2, size / 2);
    c.scale(scale, scale);

    if (color) {
      c.shadowColor = color;
      c.shadowBlur = 22;
    }
    c.fillStyle = color || colors.text;
    c.font = "800 78px 'JetBrains Mono', monospace";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText(String(n), 0, 0);
    c.restore();
  }
  drawNumber("?");

  async function play() {
    if (busy) return;
    const pick = Math.floor(Number(input.value));
    if (!Number.isInteger(pick) || pick < 1 || pick > 100) {
      haptic("warning");
      return ui.error("Введите число от 1 до 100");
    }
    if (!ui.validAmount()) {
      haptic("warning");
      return ui.error(`Ставка ${cfg.min_bet}–${cfg.max_bet} ★`);
    }

    busy = true; ui.busy(true); ui.error(""); ui.result(""); ui.setOutcome(null);
    haptic("medium");

    try {
      let n, win, payout = 0;

      if (freePlay) {
        await pool.run(750, (t) => drawNumber(1 + (Math.floor(t * 45) % 100), 1 + 0.06 * Math.sin(t * 30)));
        n = 1 + Math.floor(Math.random() * 100);
        win = n === pick;
      } else {
        const placed = await api.placeBet("guess", ui.amount(), pick);
        if (destroyed) return;
        liveSession = placed.session_id;
        setBalance(placed.balance);

        await pool.run(750, (t) => drawNumber(1 + (Math.floor(t * 45) % 100), 1 + 0.06 * Math.sin(t * 30)));
        const fin = await api.finishBet(liveSession, "play");
        liveSession = null;
        setBalance(fin.balance);
        if (destroyed) return;

        n = fin.result.number;
        win = fin.win;
        payout = fin.payout;
      }

      const colors = palette();
      const col = win ? colors.accent : colors.red;
      await pool.run(380, (t) => drawNumber(n, 1 + (1 - easeOutCubic(t)) * 0.18, col));
      if (destroyed) return;

      haptic(win ? "success" : "error");
      ui.setOutcome(win ? "win" : "lose");
      ui.info(`Загадано: ${n} · ваше: ${pick}`);
      ui.result(resultHTML(win, payout, { freePlay }));
      root.querySelector(".game__retry")?.addEventListener("click", () => {
        haptic("light");
        ui.result("");
        ui.setOutcome(null);
        drawNumber("?");
      });
    } catch (e) {
      if (!destroyed) { haptic("error"); ui.error(e.message); }
    } finally {
      busy = false;
      if (!destroyed) ui.busy(false);
    }
  }
  ui.onGo(play);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") play(); });

  return {
    destroy() {
      destroyed = true;
      pool.cancelAll();
      if (liveSession) api.finishBet(liveSession, "play").then((r) => setBalance(r.balance)).catch(() => {});
    },
  };
}
