// Мины 5×5: поддерживает серверную игру на ставки и локальный Free-режим.
import {
  shellHTML, bindShell, setupCanvas, palette, roundRectPath,
  fmt, resultHTML, gameConfig, haptic,
} from "./shared.js";

const GAP = 6;

export function mount({ root, game, balance, api, setBalance, onBack, freePlay = false }) {
  const cfg = gameConfig(game);
  root.innerHTML = shellHTML(game.title, cfg, balance, { freePlay });
  const ui = bindShell(root, cfg, { onBack, freePlay });
  const { ctx: c, size } = setupCanvas(ui.canvas, 220);
  const CELL = (size - GAP * 6) / 5;

  let phase = "bet";
  let sessionId = null, opened = [], minesRevealed = null, localMines = new Set(), multiplier = 1;
  let pendingCell = null, destroyed = false, raf = 0;

  ui.pickRoot.innerHTML = `
    <div style="display:flex; align-items:center; justify-content:space-between; gap:10px;">
      <span class="card__hint">Мин на поле: ${cfg.mines_count}</span>
      <button class="btn-pill btn-pill--accept game__cashout" type="button" disabled>Забрать</button>
    </div>`;
  const cashoutBtn = ui.pickRoot.querySelector(".game__cashout");
  ui.setGoText(freePlay ? "Начать поле" : "Сделать ставку");
  ui.info(freePlay ? "Нажмите «Начать поле» и открывайте клетки" : "Сделайте ставку и открывайте клетки");

  function calcMultiplier(openedCount) {
    let prob = 1;
    for (let i = 0; i < openedCount; i++) {
      prob *= (25 - cfg.mines_count - i) / (25 - i);
    }
    return Number(((1 - cfg.commission) / prob).toFixed(2));
  }

  function draw(now) {
    const colors = palette();
    c.clearRect(0, 0, size, size);
    for (let i = 0; i < 25; i++) {
      const x = GAP + (i % 5) * (CELL + GAP);
      const y = GAP + Math.floor(i / 5) * (CELL + GAP);
      roundRectPath(c, x, y, CELL, CELL, 8);
      const isOpen = opened.includes(i);
      const isMine = minesRevealed?.includes(i);

      c.fillStyle = isOpen
        ? "rgba(0, 230, 118, 0.16)"
        : isMine
        ? "rgba(255, 77, 77, 0.18)"
        : colors.elevated;
      c.fill();
      c.lineWidth = 1.5;
      c.strokeStyle = isOpen ? colors.accent : isMine ? colors.red : colors.border;
      c.stroke();

      if (i === pendingCell) {
        c.globalAlpha = 0.35 + 0.25 * Math.sin(now / 120);
        c.fillStyle = colors.accent;
        c.fill();
        c.globalAlpha = 1;
      }
      if (isOpen || isMine) {
        c.fillStyle = isOpen ? colors.accent : colors.red;
        c.font = `800 ${CELL * 0.48}px system-ui`;
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText(isOpen ? "★" : "💣", x + CELL / 2, y + CELL / 2 + 1);
      }
    }
    raf = requestAnimationFrame(draw);
  }
  raf = requestAnimationFrame(draw);

  ui.canvas.addEventListener("click", (e) => {
    if (phase !== "playing" || pendingCell !== null) return;
    const col = Math.floor((e.offsetX - GAP) / (CELL + GAP));
    const row = Math.floor((e.offsetY - GAP) / (CELL + GAP));
    if (col < 0 || col > 4 || row < 0 || row > 4) return;
    const cell = row * 5 + col;
    if (!opened.includes(cell)) openCell(cell);
  });

  async function openCell(cell) {
    haptic("light");
    if (freePlay) {
      if (localMines.has(cell)) {
        minesRevealed = [...localMines];
        finishRound({ win: false, multiplier, payout: 0 });
      } else {
        opened.push(cell);
        multiplier = calcMultiplier(opened.length);
        ui.info(`Открыто: ${opened.length} · Множитель ×${multiplier}`);
        cashoutBtn.disabled = false;
        haptic("success");
      }
      return;
    }

    pendingCell = cell;
    cashoutBtn.disabled = true;
    ui.error("");
    try {
      const res = await api.finishBet(sessionId, "open", { cell });
      if (destroyed) return;
      setBalance(res.balance);
      if (res.finished) {
        opened = res.result.opened;
        minesRevealed = res.result.mines;
        finishRound(res);
      } else {
        opened = res.opened;
        multiplier = res.multiplier;
        ui.info(`Множитель ×${multiplier} · забрать: ${fmt(ui.amount() * multiplier)} ★`);
        cashoutBtn.disabled = false;
      }
    } catch (e) {
      if (!destroyed) ui.error(e.message);
    } finally {
      pendingCell = null;
    }
  }

  async function start() {
    if (phase !== "bet") return;
    if (!ui.validAmount()) { haptic("warning"); return ui.error(`Ставка ${cfg.min_bet}–${cfg.max_bet} ★`); }
    ui.busy(true); ui.error(""); ui.result(""); ui.setOutcome(null);
    haptic("medium");

    if (freePlay) {
      localMines = new Set();
      while (localMines.size < cfg.mines_count) localMines.add(Math.floor(Math.random() * 25));
      opened = []; minesRevealed = null; multiplier = 1; phase = "playing";
      ui.setGoText("Раунд идёт…");
      ui.info("Открывайте безопасные клетки");
      return;
    }

    try {
      const placed = await api.placeBet("mines", ui.amount(), null);
      if (destroyed) return;
      sessionId = placed.session_id;
      setBalance(placed.balance);
      opened = []; minesRevealed = null; multiplier = 1; phase = "playing";
      ui.setGoText("Раунд идёт…");
      ui.info("Открывайте клетки — множитель растёт");
    } catch (e) {
      if (!destroyed) { ui.error(e.message); ui.busy(false); }
    }
  }
  ui.onGo(start);

  cashoutBtn.addEventListener("click", async () => {
    if (phase !== "playing" || pendingCell !== null || !opened.length) return;
    cashoutBtn.disabled = true;
    haptic("success");

    if (freePlay) {
      minesRevealed = [...localMines];
      finishRound({ win: true, multiplier, payout: 0 });
      return;
    }

    try {
      const res = await api.finishBet(sessionId, "cashout");
      if (destroyed) return;
      setBalance(res.balance);
      minesRevealed = res.result.mines;
      finishRound(res);
    } catch (e) {
      if (!destroyed) { ui.error(e.message); cashoutBtn.disabled = false; }
    }
  });

  function finishRound(res) {
    phase = "done";
    haptic(res.win ? "success" : "error");
    ui.setOutcome(res.win ? "win" : "lose");
    ui.info(res.win ? `Забрали ×${res.multiplier}` : "Мина! Раунд окончен");
    ui.result(resultHTML(res.win, res.payout, { freePlay }));
    root.querySelector(".game__retry")?.addEventListener("click", reset);
  }

  function reset() {
    haptic("light");
    phase = "bet"; sessionId = null;
    opened = []; minesRevealed = null; multiplier = 1;
    cashoutBtn.disabled = true;
    ui.result(""); ui.error(""); ui.setOutcome(null);
    ui.setGoText(freePlay ? "Начать поле" : "Сделать ставку");
    ui.busy(false);
    ui.info(freePlay ? "Нажмите «Начать поле» и открывайте клетки" : "Сделайте ставку и открывайте клетки");
  }

  return {
    destroy() {
      destroyed = true;
      cancelAnimationFrame(raf);
      if (!freePlay && phase === "playing" && sessionId && pendingCell === null) {
        const action = opened.length ? "cashout" : "cancel";
        api.finishBet(sessionId, action).then((r) => setBalance(r.balance)).catch(() => {});
      }
    },
  };
}
