// Кости: выбор числа (×6·(1−комиссия)) или диапазона 1–3 / 4–6 (×2·(1−комиссия)).
import {
  shellHTML, bindShell, setupCanvas, palette, roundRectPath, tweenPool,
  easeOutCubic, easeOutBack, resultHTML, gameConfig, haptic,
} from "./shared.js";

const PIPS = {
  1: [[0, 0]],
  2: [[-1, -1], [1, 1]],
  3: [[-1, -1], [0, 0], [1, 1]],
  4: [[-1, -1], [1, -1], [-1, 1], [1, 1]],
  5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]],
  6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]],
};

export function mount({ root, game, balance, api, setBalance, onBack, freePlay = false }) {
  const cfg = gameConfig(game);
  root.innerHTML = shellHTML(game.title, cfg, balance, { freePlay });
  const ui = bindShell(root, cfg, { onBack, freePlay });
  const pool = tweenPool();
  const { ctx: c, size } = setupCanvas(ui.canvas, 220);

  let pick = null, busy = false, destroyed = false, liveSession = null;

  ui.pickRoot.innerHTML = `
    <div class="pick-grid">
      ${[1, 2, 3, 4, 5, 6].map((n) => `<button class="pick-btn" data-n="${n}" type="button">${n}</button>`).join("")}
      <button class="pick-btn pick-btn--wide" data-r="low" type="button">1–3 <span class="pick-btn__sub">×${(2 * (1 - cfg.commission)).toFixed(2)}</span></button>
      <button class="pick-btn pick-btn--wide" data-r="high" type="button">4–6 <span class="pick-btn__sub">×${(2 * (1 - cfg.commission)).toFixed(2)}</span></button>
    </div>`;

  ui.info("Выберите число или диапазон");

  ui.pickRoot.addEventListener("click", (e) => {
    const btn = e.target.closest(".pick-btn");
    if (!btn || busy) return;
    haptic("light");
    ui.setOutcome(null);
    ui.result("");
    ui.pickRoot.querySelectorAll(".pick-btn").forEach((b) => b.classList.remove("is-active"));
    btn.classList.add("is-active");

    if (btn.dataset.n) {
      pick = { type: "exact", value: Number(btn.dataset.n) };
      ui.info(freePlay ? `Цель: число ${btn.dataset.n}` : `Точное число · ×${(6 * (1 - cfg.commission)).toFixed(2)}`);
    } else {
      pick = btn.dataset.r === "low" ? { type: "range", from: 1, to: 3 } : { type: "range", from: 4, to: 6 };
      ui.info(freePlay ? `Цель: диапазон ${btn.dataset.r === "low" ? "1–3" : "4–6"}` : `Диапазон · ×${(2 * (1 - cfg.commission)).toFixed(2)}`);
    }
  });

  function drawDie(face, { angle = 0, scale = 1, glow = null } = {}) {
    const colors = palette();
    c.clearRect(0, 0, size, size);
    c.save();
    c.translate(size / 2, size / 2);
    c.rotate(angle);
    c.scale(scale, scale);

    if (glow) {
      c.shadowColor = glow;
      c.shadowBlur = 24;
    }

    roundRectPath(c, -64, -64, 128, 128, 24);
    c.fillStyle = colors.elevated;
    c.fill();
    c.shadowBlur = 0;

    c.lineWidth = 2;
    c.strokeStyle = glow || colors.border;
    c.stroke();

    c.fillStyle = glow || colors.text;
    for (const [px, py] of PIPS[face]) {
      c.beginPath();
      c.arc(px * 34, py * 34, face === 1 ? 13 : 10, 0, Math.PI * 2);
      c.fill();
    }
    c.restore();
  }
  drawDie(1);

  function checkLocalWin(roll) {
    if (pick.type === "exact") return roll === pick.value;
    return roll >= pick.from && roll <= pick.to;
  }

  async function play() {
    if (busy) return;
    if (!pick) {
      haptic("warning");
      return ui.error("Сначала выберите число или диапазон");
    }
    if (!ui.validAmount()) {
      haptic("warning");
      return ui.error(`Ставка ${cfg.min_bet}–${cfg.max_bet} ★`);
    }

    busy = true;
    ui.busy(true);
    ui.error("");
    ui.result("");
    ui.setOutcome(null);
    haptic("medium");

    try {
      let roll, win, payout = 0;

      if (freePlay) {
        await pool.run(650, (t) =>
          drawDie(1 + (Math.floor(t * 14) % 6), {
            angle: Math.sin(t * 22) * (1 - t) * 0.55,
            scale: 1 + Math.sin(t * Math.PI) * 0.12,
          })
        );
        roll = 1 + Math.floor(Math.random() * 6);
        win = checkLocalWin(roll);
      } else {
        const placed = await api.placeBet("dice", ui.amount(), pick);
        if (destroyed) return;
        liveSession = placed.session_id;
        setBalance(placed.balance);

        await pool.run(650, (t) =>
          drawDie(1 + (Math.floor(t * 14) % 6), {
            angle: Math.sin(t * 22) * (1 - t) * 0.55,
            scale: 1 + Math.sin(t * Math.PI) * 0.12,
          })
        );
        const fin = await api.finishBet(liveSession, "play");
        liveSession = null;
        setBalance(fin.balance);
        if (destroyed) return;

        roll = fin.result.roll;
        win = fin.win;
        payout = fin.payout;
      }

      const colors = palette();
      const glowColor = win ? colors.accent : colors.red;

      await pool.run(380, (t) =>
        drawDie(roll, {
          angle: (1 - easeOutCubic(t)) * 0.35,
          scale: 0.88 + easeOutBack(t) * 0.12,
          glow: glowColor,
        })
      );
      if (destroyed) return;

      haptic(win ? "success" : "error");
      ui.setOutcome(win ? "win" : "lose");
      ui.info(`Выпало: ${roll}`);
      ui.result(resultHTML(win, payout, { freePlay }));
      root.querySelector(".game__retry")?.addEventListener("click", () => {
        haptic("light");
        ui.result("");
        ui.setOutcome(null);
        drawDie(1);
      });
    } catch (e) {
      if (!destroyed) {
        haptic("error");
        ui.error(e.message);
      }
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
