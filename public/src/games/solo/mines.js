// Мины 5×5: каждое открытие проверяет СЕРВЕР (мины клиенту неизвестны).
// Множитель растёт с каждым безопасным открытием; «Забрать» фиксирует выигрыш.
import {
  shellHTML, bindShell, setupCanvas, palette, roundRectPath, fmt, resultHTML, gameConfig,
} from "./shared.js";

const GAP = 6;

export function mount({ root, game, balance, api, setBalance, onBack }) {
  const cfg = gameConfig(game);
  root.innerHTML = shellHTML(game.title, cfg, balance);
  const ui = bindShell(root, cfg, { onBack });
  const { ctx: c, size } = setupCanvas(ui.canvas);
  const colors = palette();
  const CELL = (size - GAP * 6) / 5;

  let phase = "bet";            // bet → playing → done
  let sessionId = null, opened = [], minesRevealed = null, multiplier = 1;
  let pendingCell = null, destroyed = false, raf = 0;

  ui.pickRoot.innerHTML = `
    <p class="card__hint">Мин на поле: ${cfg.mines_count}</p>
    <button class="btn game__cashout" type="button" disabled>Забрать</button>`;
  const cashoutBtn = ui.pickRoot.querySelector(".game__cashout");
  ui.info("Сделайте ставку и открывайте клетки");

  function draw(now) {
    c.clearRect(0, 0, size, size);
    for (let i = 0; i < 25; i++) {
      const x = GAP + (i % 5) * (CELL + GAP);
      const y = GAP + Math.floor(i / 5) * (CELL + GAP);
      roundRectPath(c, x, y, CELL, CELL, 8);
      const isOpen = opened.includes(i);
      const isMine = minesRevealed?.includes(i);
      c.fillStyle = isOpen ? "rgba(34,160,107,.18)" : isMine ? "rgba(229,57,53,.18)" : colors.bg;
      c.fill();
      c.lineWidth = 1.5; c.strokeStyle = colors.hint; c.stroke();
      if (i === pendingCell) {
        c.globalAlpha = 0.35 + 0.25 * Math.sin(now / 120);
        c.fillStyle = colors.accent; c.fill();
        c.globalAlpha = 1;
      }
      if (isOpen || isMine) {
        c.fillStyle = isOpen ? "#22a06b" : "#e53935";
        c.font = `bold ${CELL * 0.5}px system-ui`;
        c.textAlign = "center"; c.textBaseline = "middle";
        c.fillText(isOpen ? "★" : "✦", x + CELL / 2, y + CELL / 2 + 1);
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
    pendingCell = cell;
    cashoutBtn.disabled = true;
    ui.error("");
    try {
      const res = await api.finishBet(sessionId, "open", { cell });
      if (destroyed) return;
      setBalance(res.balance);
      if (res.finished) {
        opened = res.result.opened; minesRevealed = res.result.mines;
        finishRound(res);
      } else {
        opened = res.opened; multiplier = res.multiplier;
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
    if (!ui.validAmount()) return ui.error(`Ставка ${cfg.min_bet}–${cfg.max_bet} ★`);
    ui.busy(true); ui.error(""); ui.result("");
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
    ui.info(res.win ? `Забрали ×${res.multiplier}` : "Мина! Ставка сгорела");
    ui.result(resultHTML(res.win, res.payout));
    root.querySelector(".game__retry").addEventListener("click", reset);
  }

  function reset() {
    phase = "bet"; sessionId = null;
    opened = []; minesRevealed = null; multiplier = 1;
    cashoutBtn.disabled = true;
    ui.result(""); ui.error(""); ui.setGoText("Играть"); ui.busy(false);
    ui.info("Сделайте ставку и открывайте клетки");
  }

  return {
    destroy() {
      destroyed = true;
      cancelAnimationFrame(raf);
      if (phase === "playing" && sessionId && pendingCell === null) {
        const action = opened.length ? "cashout" : "cancel";
        api.finishBet(sessionId, action).then((r) => setBalance(r.balance)).catch(() => {});
      }
    },
  };
}