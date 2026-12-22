// Угадай число 1–100: ×100·(1−комиссия). Анимация — «рулетка» чисел на Canvas.
import {
  shellHTML, bindShell, setupCanvas, palette, tweenPool, easeOutCubic, resultHTML, gameConfig,
} from "./shared.js";

export function mount({ root, game, balance, api, setBalance, onBack }) {
  const cfg = gameConfig(game);
  root.innerHTML = shellHTML(game.title, cfg, balance);
  const ui = bindShell(root, cfg, { onBack });
  const pool = tweenPool();
  const { ctx: c, size } = setupCanvas(ui.canvas);
  const colors = palette();

  let busy = false, destroyed = false, liveSession = null;

  ui.pickRoot.innerHTML = `
    <input class="field pick-input" type="number" inputmode="numeric" min="1" max="100" step="1" placeholder="Ваше число: 1–100">`;
  ui.info(`Выплата ×${(100 * (1 - cfg.commission)).toFixed(2)} при точном попадании`);
  const input = ui.pickRoot.querySelector(".pick-input");

  function drawNumber(n, scale = 1, color = colors.text) {
    c.clearRect(0, 0, size, size);
    c.save();
    c.translate(size / 2, size / 2);
    c.scale(scale, scale);
    c.fillStyle = color;
    c.font = "bold 84px system-ui"; c.textAlign = "center"; c.textBaseline = "middle";
    c.fillText(String(n), 0, 0);
    c.restore();
  }
  drawNumber("?");

  async function play() {
    if (busy) return;
    const pick = Math.floor(Number(input.value));
    if (!Number.isInteger(pick) || pick < 1 || pick > 100) return ui.error("Введите число от 1 до 100");
    if (!ui.validAmount()) return ui.error(`Ставка ${cfg.min_bet}–${cfg.max_bet} ★`);
    busy = true; ui.busy(true); ui.error(""); ui.result("");
    try {
      const placed = await api.placeBet("guess", ui.amount(), pick);
      if (destroyed) return;
      liveSession = placed.session_id;
      setBalance(placed.balance);

      await pool.run(800, (t) => drawNumber(1 + (Math.floor(t * 40) % 100), 1 + 0.05 * Math.sin(t * 30)));
      const fin = await api.finishBet(liveSession, "play");
      liveSession = null;
      setBalance(fin.balance);
      if (destroyed) return;

      const n = fin.result.number;
      const col = fin.win ? "#22a06b" : colors.text;
      await pool.run(400, (t) => drawNumber(n, 1 + (1 - easeOutCubic(t)) * 0.15, col));
      if (destroyed) return;
      ui.info(`Загадано: ${n} · ваше число: ${pick}`);
      ui.result(resultHTML(fin.win, fin.payout));
      root.querySelector(".game__retry").addEventListener("click", () => { ui.result(""); drawNumber("?"); });
    } catch (e) {
      if (!destroyed) ui.error(e.message);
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