// 6 анимированных игр (Crash, Колесо, Plinko, Hi-Lo, Рулетка, Сейф) — работают и на ставки ★, и в Free-режиме
import {
  shellHTML, bindShell, setupCanvas, palette, roundRectPath,
  tweenPool, easeOutCubic, resultHTML, gameConfig, haptic, fmt,
} from "./shared.js";

export function mount({ root, game, balance, api, setBalance, onBack, freePlay = false }) {
  const cfg = gameConfig(game);
  root.innerHTML = shellHTML(game.title, cfg, balance, { freePlay });
  const ui = bindShell(root, cfg, { onBack, freePlay });
  const pool = tweenPool();
  const { ctx: c, size } = setupCanvas(ui.canvas, 220);

  let destroyed = false, raf = 0;

  async function chargeBet() {
    if (freePlay) return 0;
    if (!ui.validAmount()) {
      haptic("warning");
      ui.error(`Ставка ${cfg.min_bet}–${cfg.max_bet} ★`);
      return null;
    }
    const bet = ui.amount();
    const res = await api.placeBet(game.slug, bet, {});
    setBalance(res.balance);
    return bet;
  }

  async function creditWin(bet, mult, title) {
    if (freePlay || !bet || mult <= 0) return 0;
    const payout = Math.round(bet * mult);
    const res = await api.creditArcadeWin(payout, title);
    setBalance(res.balance);
    return payout;
  }

  const handlers = {
    crash: setupCrash,
    wheel: setupWheel,
    plinko: setupPlinko,
    hilo: setupHiLo,
    roulette: setupRoulette,
    safe: setupSafe,
  };

  const cleanup = (handlers[game.slug] || setupWheel)();

  /* ================= 1. CRASH (РАКЕТА) ================= */
  function setupCrash() {
    let running = false, mult = 1.0, crashAt = 2.0, startTime = 0, activeBet = 0;
    ui.setGoText(freePlay ? "Запустить ракету" : "Ставка и запуск");
    ui.info("Успейте забрать до взрыва!");

    function drawCrash(m, exploded = false) {
      const colors = palette();
      c.clearRect(0, 0, size, size);

      c.strokeStyle = colors.border;
      c.lineWidth = 1;
      for (let i = 1; i < 4; i++) {
        const p = (size / 4) * i;
        c.beginPath(); c.moveTo(0, p); c.lineTo(size, p); c.stroke();
      }

      const progress = Math.min(1, (m - 1) / 4);
      const endX = 24 + progress * (size - 48);
      const endY = size - 24 - Math.pow(progress, 1.35) * (size - 56);

      c.beginPath();
      c.moveTo(20, size - 20);
      c.quadraticCurveTo(endX * 0.6, size - 20, endX, endY);
      c.strokeStyle = exploded ? colors.red : colors.accent;
      c.lineWidth = 4;
      c.stroke();

      c.font = "26px system-ui";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(exploded ? "💥" : "🚀", endX, endY - 8);

      c.fillStyle = exploded ? colors.red : colors.text;
      c.font = "800 38px 'JetBrains Mono', monospace";
      c.fillText(`×${m.toFixed(2)}`, size / 2, size / 2 - 10);
    }
    drawCrash(1.0);

    function tick(now) {
      if (!running || destroyed) return;
      const elapsed = (now - startTime) / 1000;
      mult = Math.pow(Math.E, elapsed * 0.42);
      if (mult >= crashAt) {
        running = false;
        drawCrash(crashAt, true);
        haptic("error");
        ui.setOutcome("lose");
        ui.info(`Взрыв на ×${crashAt.toFixed(2)}`);
        ui.setGoText(freePlay ? "Запустить ракету" : "Ставка и запуск");
        ui.result(resultHTML(false, 0, { freePlay }));
        root.querySelector(".game__retry")?.addEventListener("click", () => {
          ui.result("");
          ui.setOutcome(null);
          drawCrash(1.0);
        });
        return;
      }
      drawCrash(mult, false);
      if (!freePlay) {
        ui.setGoText(`ЗАБРАТЬ ${fmt(Math.round(activeBet * mult))} ★`);
      }
      raf = requestAnimationFrame(tick);
    }

    ui.onGo(async () => {
      if (!running) {
        ui.error("");
        try {
          const bet = await chargeBet();
          if (bet === null) return;
          activeBet = bet;
        } catch (e) {
          haptic("error");
          return ui.error(e.message);
        }

        running = true;
        mult = 1.0;
        crashAt = Number((1.15 + Math.pow(Math.random(), 2.2) * 6.5).toFixed(2));
        startTime = performance.now();
        ui.result("");
        ui.setOutcome(null);
        ui.setGoText("ЗАБРАТЬ СЕЙЧАС");
        ui.info("Ракета набирает высоту…");
        haptic("medium");
        raf = requestAnimationFrame(tick);
      } else {
        running = false;
        cancelAnimationFrame(raf);
        const payout = await creditWin(activeBet, mult, "Crash Ракета");
        haptic("success");
        ui.setOutcome("win");
        ui.info(`Забрали на ×${mult.toFixed(2)}!`);
        ui.setGoText(freePlay ? "Запустить ракету" : "Ставка и запуск");
        ui.result(resultHTML(true, payout, { freePlay }));
        root.querySelector(".game__retry")?.addEventListener("click", () => {
          ui.result("");
          ui.setOutcome(null);
          drawCrash(1.0);
        });
      }
    });
    return () => cancelAnimationFrame(raf);
  }

  /* ================= 2. КОЛЕСО ФОРТУНЫ ================= */
  function setupWheel() {
    const SECTORS = [
      { label: "×2", mult: 2, color: "#00E676" },
      { label: "×0", mult: 0, color: "#252936" },
      { label: "×3", mult: 3, color: "#2AABEE" },
      { label: "×0", mult: 0, color: "#1E212B" },
      { label: "×5", mult: 5, color: "#F5B301" },
      { label: "×0", mult: 0, color: "#252936" },
      { label: "×1.5", mult: 1.5, color: "#00E676" },
      { label: "×0", mult: 0, color: "#1E212B" },
    ];
    let angle = 0, busy = false;
    ui.setGoText(freePlay ? "Крутить колесо" : "Крутить за ставку");
    ui.info("Выбейте цветной сектор с множителем");

    function drawWheel(rot) {
      const colors = palette();
      const cx = size / 2, cy = size / 2 + 6, r = 84;
      const step = (Math.PI * 2) / SECTORS.length;
      c.clearRect(0, 0, size, size);

      SECTORS.forEach((s, i) => {
        const a0 = rot + i * step;
        const a1 = a0 + step;
        c.beginPath();
        c.moveTo(cx, cy);
        c.arc(cx, cy, r, a0, a1);
        c.closePath();
        c.fillStyle = s.color;
        c.fill();
        c.strokeStyle = colors.bg;
        c.lineWidth = 2;
        c.stroke();

        c.save();
        c.translate(cx, cy);
        c.rotate(a0 + step / 2);
        c.fillStyle = s.mult > 0 ? "#0D0E12" : "#8A8F9E";
        c.font = "800 13px 'JetBrains Mono', monospace";
        c.textAlign = "right";
        c.textBaseline = "middle";
        c.fillText(s.label, r - 12, 0);
        c.restore();
      });

      c.beginPath();
      c.moveTo(cx - 9, 10);
      c.lineTo(cx + 9, 10);
      c.lineTo(cx, 26);
      c.closePath();
      c.fillStyle = "#FFFFFF";
      c.fill();
    }
    drawWheel(0);

    ui.onGo(async () => {
      if (busy) return;
      ui.error("");
      let bet = 0;
      try {
        bet = await chargeBet();
        if (bet === null) return;
      } catch (e) {
        haptic("error");
        return ui.error(e.message);
      }

      busy = true; ui.busy(true); ui.result(""); ui.setOutcome(null);
      haptic("medium");
      const targetIdx = Math.floor(Math.random() * SECTORS.length);
      const step = (Math.PI * 2) / SECTORS.length;
      const targetAngle = -Math.PI / 2 - (targetIdx + 0.5) * step + Math.PI * 10;
      const startAngle = angle % (Math.PI * 2);

      await pool.run(1400, (t) => {
        angle = startAngle + (targetAngle - startAngle) * easeOutCubic(t);
        drawWheel(angle);
      });
      if (destroyed) return;

      const hit = SECTORS[targetIdx];
      const win = hit.mult > 0;
      const payout = await creditWin(bet, hit.mult, "Колесо Фортуны");
      haptic(win ? "success" : "error");
      ui.setOutcome(win ? "win" : "lose");
      ui.info(`Выпал сектор: ${hit.label}`);
      ui.result(resultHTML(win, payout, { freePlay }));
      root.querySelector(".game__retry")?.addEventListener("click", () => {
        ui.result("");
        ui.setOutcome(null);
      });
      busy = false; ui.busy(false);
    });
  }

  /* ================= 3. PLINKO (ШАРИКИ) ================= */
  function setupPlinko() {
    const SLOTS = [
      { label: "×5", mult: 5 },
      { label: "×2", mult: 2 },
      { label: "×0.5", mult: 0.5 },
      { label: "×0", mult: 0 },
      { label: "×0.5", mult: 0.5 },
      { label: "×2", mult: 2 },
      { label: "×5", mult: 5 },
    ];
    let busy = false;
    ui.setGoText(freePlay ? "Бросить шарик" : "Бросить за ставку");
    ui.info("Крайние лунки дают ×2 и ×5");

    function drawBoard(bx = null, by = null) {
      const colors = palette();
      c.clearRect(0, 0, size, size);

      c.fillStyle = colors.secondary;
      for (let row = 0; row < 6; row++) {
        const count = row + 3;
        const y = 34 + row * 24;
        const span = (count - 1) * 24;
        for (let i = 0; i < count; i++) {
          const x = size / 2 - span / 2 + i * 24;
          c.beginPath();
          c.arc(x, y, 3, 0, Math.PI * 2);
          c.fill();
        }
      }

      const w = (size - 24) / SLOTS.length;
      SLOTS.forEach((s, i) => {
        const x = 12 + i * w;
        const good = s.mult >= 2;
        roundRectPath(c, x + 2, size - 30, w - 4, 22, 6);
        c.fillStyle = good ? "rgba(0,230,118,0.2)" : colors.elevated;
        c.fill();
        c.fillStyle = good ? colors.accent : colors.secondary;
        c.font = "800 10px 'JetBrains Mono', monospace";
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText(s.label, x + w / 2, size - 19);
      });

      if (bx !== null) {
        c.beginPath();
        c.arc(bx, by, 7, 0, Math.PI * 2);
        c.fillStyle = "#00E676";
        c.fill();
      }
    }
    drawBoard();

    ui.onGo(async () => {
      if (busy) return;
      ui.error("");
      let bet = 0;
      try {
        bet = await chargeBet();
        if (bet === null) return;
      } catch (e) {
        haptic("error");
        return ui.error(e.message);
      }

      busy = true; ui.busy(true); ui.result(""); ui.setOutcome(null);
      haptic("medium");
      let pos = 3;
      const path = [];
      for (let r = 0; r < 6; r++) {
        pos += Math.random() < 0.5 ? -0.5 : 0.5;
        path.push(pos);
      }
      const slotIdx = Math.max(0, Math.min(6, Math.round(pos)));
      await pool.run(950, (t) => {
        const step = Math.min(5.99, t * 6);
        const idx = Math.floor(step);
        const frac = step - idx;
        const p0 = path[idx], p1 = path[idx + 1];
        const bx = size / 2 + ((p0 + (p1 - p0) * frac) - 3) * 24;
        const by = 22 + step * 26 - Math.sin(frac * Math.PI) * 6;
        drawBoard(bx, by);
      });
      if (destroyed) return;
      const slot = SLOTS[slotIdx];
      const win = slot.mult >= 1;
      const payout = await creditWin(bet, slot.mult, "Plinko");
      haptic(win ? "success" : "error");
      ui.setOutcome(win ? "win" : "lose");
      ui.info(`Шарик упал в ${slot.label}`);
      ui.result(resultHTML(win, payout, { freePlay }));
      root.querySelector(".game__retry")?.addEventListener("click", () => {
        ui.result("");
        ui.setOutcome(null);
        drawBoard();
      });
      busy = false; ui.busy(false);
    });
  }

  /* ================= 4. HI-LO (БОЛЬШЕ / МЕНЬШЕ) ================= */
  function setupHiLo() {
    let current = 7, dir = null, busy = false;
    ui.pickRoot.innerHTML = `
      <div class="pick-grid">
        <button class="pick-btn pick-btn--wide" data-d="hi" type="button">▲ Выше</button>
        <button class="pick-btn pick-btn--wide" data-d="lo" type="button">▼ Ниже</button>
      </div>`;
    ui.setGoText(freePlay ? "Открыть карту" : "Сделать ставку");
    ui.info("Следующая карта выше или ниже? (×1.90)");
    ui.pickRoot.addEventListener("click", (e) => {
      const btn = e.target.closest(".pick-btn");
      if (!btn || busy) return;
      haptic("light");
      ui.pickRoot.querySelectorAll(".pick-btn").forEach((b) => b.classList.remove("is-active"));
      btn.classList.add("is-active");
      dir = btn.dataset.d;
    });
    function cardLabel(v) {
      return { 11: "J", 12: "Q", 13: "K", 14: "A" }[v] || String(v);
    }
    function drawCard(val, glow = null) {
      const colors = palette();
      c.clearRect(0, 0, size, size);
      roundRectPath(c, size / 2 - 52, size / 2 - 74, 104, 148, 16);
      c.fillStyle = colors.elevated;
      c.fill();
      c.lineWidth = 2;
      c.strokeStyle = glow || colors.border;
      c.stroke();
      c.fillStyle = glow || colors.text;
      c.font = "800 46px 'JetBrains Mono', monospace";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(cardLabel(val), size / 2, size / 2);
    }
    drawCard(current);
    ui.onGo(async () => {
      if (busy) return;
      if (!dir) { haptic("warning"); return ui.error("Выберите ▲ Выше или ▼ Ниже"); }
      ui.error("");
      let bet = 0;
      try {
        bet = await chargeBet();
        if (bet === null) return;
      } catch (e) {
        haptic("error");
        return ui.error(e.message);
      }
      busy = true; ui.busy(true); ui.result(""); ui.setOutcome(null);
      haptic("medium");
      await pool.run(450, (t) => drawCard(2 + (Math.floor(t * 20) % 13)));
      let next = 2 + Math.floor(Math.random() * 13);
      if (next === current) next = current === 14 ? 13 : current + 1;
      const win = dir === "hi" ? next > current : next < current;
      const colors = palette();
      current = next;
      drawCard(current, win ? colors.accent : colors.red);
      const payout = win ? await creditWin(bet, 1.9, "Больше/Меньше") : 0;
      haptic(win ? "success" : "error");
      ui.setOutcome(win ? "win" : "lose");
      ui.info(`Новая карта: ${cardLabel(current)}`);
      ui.result(resultHTML(win, payout, { freePlay }));
      root.querySelector(".game__retry")?.addEventListener("click", () => {
        ui.result("");
        ui.setOutcome(null);
      });
      busy = false; ui.busy(false);
    });
  }

  /* ================= 5. РУЛЕТКА ================= */
  function setupRoulette() {
    let pick = null, busy = false;
    ui.pickRoot.innerHTML = `
      <div class="pick-grid">
        <button class="pick-btn pick-btn--wide" data-c="red" type="button">🔴 Красное</button>
        <button class="pick-btn pick-btn--wide" data-c="black" type="button">⚫ Чёрное</button>
      </div>`;
    ui.setGoText(freePlay ? "Крутить рулетку" : "Сделать ставку");
    ui.info("Выберите цвет сектора (×1.90)");
    ui.pickRoot.addEventListener("click", (e) => {
      const btn = e.target.closest(".pick-btn");
      if (!btn || busy) return;
      haptic("light");
      ui.pickRoot.querySelectorAll(".pick-btn").forEach((b) => b.classList.remove("is-active"));
      btn.classList.add("is-active");
      pick = btn.dataset.c;
    });
    function drawRoulette(rot, resColor = null) {
      const colors = palette();
      const cx = size / 2, cy = size / 2;
      c.clearRect(0, 0, size, size);
      for (let i = 0; i < 12; i++) {
        const a0 = rot + (i * Math.PI * 2) / 12;
        const a1 = a0 + (Math.PI * 2) / 12;
        c.beginPath();
        c.arc(cx, cy, 76, a0, a1);
        c.strokeStyle = i % 2 === 0 ? "#FF4D4D" : "#2B3040";
        c.lineWidth = 22;
        c.stroke();
      }
      c.beginPath();
      c.arc(cx, cy, 44, 0, Math.PI * 2);
      c.fillStyle = resColor === "red" ? "#FF4D4D" : resColor === "black" ? "#1E212B" : colors.elevated;
      c.fill();
      c.fillStyle = "#FFFFFF";
      c.font = "800 16px system-ui";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(resColor ? (resColor === "red" ? "RED" : "BLK") : "SPIN", cx, cy);
    }
    drawRoulette(0);
    ui.onGo(async () => {
      if (busy) return;
      if (!pick) { haptic("warning"); return ui.error("Выберите Красное или Чёрное"); }
      ui.error("");
      let bet = 0;
      try {
        bet = await chargeBet();
        if (bet === null) return;
      } catch (e) {
        haptic("error");
        return ui.error(e.message);
      }
      busy = true; ui.busy(true); ui.result(""); ui.setOutcome(null);
      haptic("medium");
      const landed = Math.random() < 0.5 ? "red" : "black";
      await pool.run(900, (t) => drawRoulette(easeOutCubic(t) * Math.PI * 6));
      drawRoulette(0, landed);
      const win = landed === pick;
      const payout = win ? await creditWin(bet, 1.9, "Рулетка") : 0;
      haptic(win ? "success" : "error");
      ui.setOutcome(win ? "win" : "lose");
      ui.info(`Выпало: ${landed === "red" ? "Красное" : "Чёрное"}`);
      ui.result(resultHTML(win, payout, { freePlay }));
      root.querySelector(".game__retry")?.addEventListener("click", () => {
        ui.result("");
        ui.setOutcome(null);
        drawRoulette(0);
      });
      busy = false; ui.busy(false);
    });
  }

  /* ================= 6. ВЗЛОМ СЕЙФА ================= */
  function setupSafe() {
    let pick = null, busy = false;
    ui.pickRoot.innerHTML = `
      <div class="pick-grid" style="grid-template-columns: repeat(4, 1fr);">
        ${[1, 2, 3, 4].map((n) => `#${n}`).join("")}
      </div>`;
    ui.setGoText(freePlay ? "Открыть сейф" : "Взломать за ставку");
    ui.info("Угадайте сейф с алмазом (×3.80)");
    ui.pickRoot.addEventListener("click", (e) => {
      const btn = e.target.closest(".pick-btn");
      if (!btn || busy) return;
      haptic("light");
      ui.pickRoot.querySelectorAll(".pick-btn").forEach((b) => b.classList.remove("is-active"));
      btn.classList.add("is-active");
      pick = Number(btn.dataset.s);
    });
    function drawSafes(openedIdx = null, winIdx = null) {
      const colors = palette();
      c.clearRect(0, 0, size, size);
      const box = 76, gap = 16;
      const start = (size - (box * 2 + gap)) / 2;
      for (let i = 0; i < 4; i++) {
        const x = start + (i % 2) * (box + gap);
        const y = start + Math.floor(i / 2) * (box + gap);
        const num = i + 1;
        const isPicked = openedIdx === num;
        const isWin = winIdx === num;
        roundRectPath(c, x, y, box, box, 14);
        c.fillStyle = isPicked ? (isWin ? "rgba(0,230,118,0.2)" : "rgba(255,77,77,0.2)") : colors.elevated;
        c.fill();
        c.lineWidth = 2;
        c.strokeStyle = isPicked ? (isWin ? colors.accent : colors.red) : pick === num ? colors.accent : colors.border;
        c.stroke();
        c.fillStyle = colors.text;
        c.font = "800 22px system-ui";
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText(openedIdx ? (isWin ? "💎" : "🔒") : `#${num}`, x + box / 2, y + box / 2);
      }
    }
    drawSafes();
    ui.onGo(async () => {
      if (busy) return;
      if (!pick) { haptic("warning"); return ui.error("Выберите номер сейфа #1–#4"); }
      ui.error("");
      let bet = 0;
      try {
        bet = await chargeBet();
        if (bet === null) return;
      } catch (e) {
        haptic("error");
        return ui.error(e.message);
      }
      busy = true; ui.busy(true); ui.result(""); ui.setOutcome(null);
      haptic("medium");
      const secret = 1 + Math.floor(Math.random() * 4);
      await pool.run(400, () => drawSafes());
      const win = pick === secret;
      drawSafes(pick, secret);
      const payout = win ? await creditWin(bet, 3.8, "Взлом сейфа") : 0;
      haptic(win ? "success" : "error");
      ui.setOutcome(win ? "win" : "lose");
      ui.info(win ? "Сейф взломан!" : `Алмаз был в сейфе #${secret}`);
      ui.result(resultHTML(win, payout, { freePlay }));
      root.querySelector(".game__retry")?.addEventListener("click", () => {
        ui.result("");
        ui.setOutcome(null);
        drawSafes();
      });
      busy = false; ui.busy(false);
    });
  }

  return {
    destroy() {
      destroyed = true;
      pool.cancelAll();
      cancelAnimationFrame(raf);
      cleanup?.();
    },
  };
}