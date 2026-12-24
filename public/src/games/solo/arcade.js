// 12 анимированных игр (Crash, Колесо, Plinko, Hi-Lo, Рулетка, Сейф,
// Башня, КНБ, Пенальти, Джекпот, Блэкджек, Напёрстки)
import {
  shellHTML, bindShell, setupCanvas, palette, roundRectPath,
  tweenPool, easeOutCubic, resultHTML, gameConfig, haptic, fmt,
} from "./shared.js";
import {
  easeOutBack, easeOutElastic, ParticleSystem, makeShaker,
} from "./effects.js";

export function mount({ root, game, balance, api, setBalance, onBack, freePlay = false }) {
  const cfg = gameConfig(game);
  root.innerHTML = shellHTML(game.title, cfg, balance, { freePlay });
  const ui = bindShell(root, cfg, { onBack, freePlay });
  const pool = tweenPool();
  const { ctx: c, size } = setupCanvas(ui.canvas, 220);

  let destroyed = false, raf = 0;
  const particles = new ParticleSystem();
  const shaker = makeShaker();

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

  async function refundBet(amount) {
    if (freePlay || !amount) return 0;
    const res = await api.refundArcadeBet(amount);
    setBalance(res.balance);
    return res.payout ?? amount;
  }

  function attachRetry(draw) {
    root.querySelector(".game__retry")?.addEventListener("click", () => {
      ui.result("");
      ui.setOutcome(null);
      particles.clear();
      shaker.reset();
      draw();
    });
  }

  const handlers = {
    crash: setupCrash, wheel: setupWheel, plinko: setupPlinko,
    hilo: setupHiLo, roulette: setupRoulette, safe: setupSafe,
    tower: setupTower, rps: setupRps, penalty: setupPenalty,
    jackpot: setupJackpot, blackjack: setupBlackjack, thimbles: setupThimbles,
  };
  const cleanup = (handlers[game.slug] || setupWheel)();

  /* ============ 1. CRASH ============ */
  function setupCrash() {
    let running = false, mult = 1.0, crashAt = 2.0, startTime = 0, activeBet = 0;
    ui.setGoText(freePlay ? "Запустить ракету" : "Ставка и запуск");
    ui.info("Успейте забрать до взрыва!");

    function drawCrash(m, exploded = false) {
      const colors = palette();
      c.clearRect(0, 0, size, size);
      c.save();
      shaker.apply(c);

      c.strokeStyle = colors.border;
      c.lineWidth = 1;
      for (let i = 1; i < 4; i++) {
        const p = (size / 4) * i;
        c.beginPath(); c.moveTo(0, p); c.lineTo(size, p); c.stroke();
      }

      const progress = Math.min(1, (m - 1) / 4);
      const endX = 24 + progress * (size - 48);
      const endY = size - 24 - Math.pow(progress, 1.35) * (size - 56);

      const grad = c.createLinearGradient(20, size - 20, endX, endY);
      grad.addColorStop(0, exploded ? "rgba(255,77,77,0)" : "rgba(0,230,118,0)");
      grad.addColorStop(1, exploded ? colors.red : colors.accent);
      c.beginPath();
      c.moveTo(20, size - 20);
      c.quadraticCurveTo(endX * 0.6, size - 20, endX, endY);
      c.strokeStyle = grad;
      c.lineWidth = 4;
      c.shadowColor = exploded ? colors.red : colors.accent;
      c.shadowBlur = 12;
      c.stroke();
      c.shadowBlur = 0;

      c.font = "26px system-ui";
      c.textAlign = "center"; c.textBaseline = "middle";
      c.fillText(exploded ? "💥" : "🚀", endX, endY - 8);

      c.fillStyle = exploded ? colors.red : colors.text;
      c.font = "800 38px 'JetBrains Mono', monospace";
      c.fillText(`×${m.toFixed(2)}`, size / 2, size / 2 - 10);

      particles.update();
      particles.draw(c);
      c.restore();
    }
    drawCrash(1.0);

    function tick(now) {
      if (!running || destroyed) return;
      const elapsed = (now - startTime) / 1000;
      mult = Math.pow(Math.E, elapsed * 0.42);

      if (Math.random() < 0.5) {
        const progress = Math.min(1, (mult - 1) / 4);
        const ex = 24 + progress * (size - 48);
        const ey = size - 24 - Math.pow(progress, 1.35) * (size - 56);
        particles.burst(ex, ey + 10, {
          count: 2, color: Math.random() < 0.5 ? "#FFB300" : "#FF4D4D",
          speed: 2, spread: 0.6, angle: Math.PI / 2, gravity: 0.05,
          life: 18, size: 3, shape: "circle",
        });
      }

      if (mult >= crashAt) {
        running = false;
        drawCrash(crashAt, true);
        shaker.shake(14);
        particles.burst(size / 2, size / 2, {
          count: 40, color: "#FF4D4D", speed: 7, life: 50, size: 5,
        });
        haptic("error");
        ui.setOutcome("lose");
        ui.info(`Взрыв на ×${crashAt.toFixed(2)}`);
        ui.setGoText(freePlay ? "Запустить ракету" : "Ставка и запуск");
        ui.result(resultHTML(false, 0, { freePlay }));
        attachRetry(() => drawCrash(1.0));
        return;
      }
      drawCrash(mult, false);
      if (!freePlay) ui.setGoText(`ЗАБРАТЬ ${fmt(Math.round(activeBet * mult))} ★`);
      raf = requestAnimationFrame(tick);
    }

    ui.onGo(async () => {
      if (!running) {
        ui.error("");
        try {
          const bet = await chargeBet();
          if (bet === null) return;
          activeBet = bet;
        } catch (e) { haptic("error"); return ui.error(e.message); }
        running = true; mult = 1.0;
        crashAt = Number((1.15 + Math.pow(Math.random(), 2.2) * 6.5).toFixed(2));
        startTime = performance.now();
        ui.result(""); ui.setOutcome(null);
        ui.setGoText("ЗАБРАТЬ СЕЙЧАС");
        ui.info("Ракета набирает высоту…");
        haptic("medium");
        raf = requestAnimationFrame(tick);
      } else {
        running = false;
        cancelAnimationFrame(raf);
        const payout = await creditWin(activeBet, mult, "Crash Ракета");
        particles.burst(size / 2, size / 2, {
          count: 40, color: "#00E676", speed: 6, life: 50, size: 5,
        });
        haptic("success");
        ui.setOutcome("win");
        ui.info(`Забрали на ×${mult.toFixed(2)}!`);
        ui.setGoText(freePlay ? "Запустить ракету" : "Ставка и запуск");
        ui.result(resultHTML(true, payout, { freePlay }));
        attachRetry(() => drawCrash(1.0));
      }
    });
    return () => cancelAnimationFrame(raf);
  }

  /* ============ 2. КОЛЕСО ============ */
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
    let angle = 0, busy = false, lastTick = 0;
    ui.setGoText(freePlay ? "Крутить колесо" : "Крутить за ставку");
    ui.info("Выбейте цветной сектор с множителем");

    function drawWheel(rot, glowIdx = -1) {
      const colors = palette();
      const cx = size / 2, cy = size / 2 + 6, r = 84;
      const step = (Math.PI * 2) / SECTORS.length;
      c.clearRect(0, 0, size, size);

      SECTORS.forEach((s, i) => {
        const a0 = rot + i * step, a1 = a0 + step;
        c.beginPath(); c.moveTo(cx, cy); c.arc(cx, cy, r, a0, a1); c.closePath();
        c.fillStyle = s.color; c.fill();
        if (i === glowIdx) {
          c.shadowColor = s.color; c.shadowBlur = 20;
          c.strokeStyle = s.color; c.lineWidth = 3;
        } else {
          c.strokeStyle = colors.bg; c.lineWidth = 2;
        }
        c.stroke(); c.shadowBlur = 0;

        c.save();
        c.translate(cx, cy); c.rotate(a0 + step / 2);
        c.fillStyle = s.mult > 0 ? "#0D0E12" : "#8A8F9E";
        c.font = "800 13px 'JetBrains Mono', monospace";
        c.textAlign = "right"; c.textBaseline = "middle";
        c.fillText(s.label, r - 12, 0);
        c.restore();
      });

      c.beginPath();
      c.moveTo(cx - 9, 10); c.lineTo(cx + 9, 10); c.lineTo(cx, 26); c.closePath();
      c.fillStyle = "#FFFFFF"; c.fill();
      particles.update(); particles.draw(c);
    }
    drawWheel(0);

    ui.onGo(async () => {
      if (busy) return;
      ui.error("");
      let bet = 0;
      try { bet = await chargeBet(); if (bet === null) return; }
      catch (e) { haptic("error"); return ui.error(e.message); }

      busy = true; ui.busy(true); ui.result(""); ui.setOutcome(null);
      haptic("medium");
      const targetIdx = Math.floor(Math.random() * SECTORS.length);
      const step = (Math.PI * 2) / SECTORS.length;
      const targetAngle = -Math.PI / 2 - (targetIdx + 0.5) * step + Math.PI * 10;
      const startAngle = angle % (Math.PI * 2);

      await pool.run(1400, (t) => {
        angle = startAngle + (targetAngle - startAngle) * easeOutCubic(t);
        drawWheel(angle);
        if (Math.floor(angle / (Math.PI / 2)) !== lastTick) {
          lastTick = Math.floor(angle / (Math.PI / 2));
          haptic("light");
        }
      });
      if (destroyed) return;

      const hit = SECTORS[targetIdx];
      const win = hit.mult > 0;
      drawWheel(angle, targetIdx);
      if (win) {
        particles.burst(size / 2, size / 2, {
          count: 30, color: hit.color, speed: 5, life: 45, size: 4,
        });
      }
      const payout = await creditWin(bet, hit.mult, "Колесо Фортуны");
      haptic(win ? "success" : "error");
      ui.setOutcome(win ? "win" : "lose");
      ui.info(`Выпал сектор: ${hit.label}`);
      ui.result(resultHTML(win, payout, { freePlay }));
      attachRetry(() => drawWheel(0));
      busy = false; ui.busy(false);
    });
  }

  /* ============ 3. PLINKO ============ */
  function setupPlinko() {
    const SLOTS = [
      { label: "×5", mult: 5 }, { label: "×2", mult: 2 },
      { label: "×0.5", mult: 0.5 }, { label: "×0", mult: 0 },
      { label: "×0.5", mult: 0.5 }, { label: "×2", mult: 2 }, { label: "×5", mult: 5 },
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
          c.beginPath(); c.arc(x, y, 3, 0, Math.PI * 2); c.fill();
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
        c.textAlign = "center"; c.textBaseline = "middle";
        c.fillText(s.label, x + w / 2, size - 19);
      });
      if (bx !== null) {
        c.shadowColor = "#00E676"; c.shadowBlur = 14;
        c.beginPath(); c.arc(bx, by, 7, 0, Math.PI * 2);
        c.fillStyle = "#00E676"; c.fill();
        c.shadowBlur = 0;
      }
      particles.update(); particles.draw(c);
    }
    drawBoard();

    ui.onGo(async () => {
      if (busy) return;
      ui.error("");
      let bet = 0;
      try { bet = await chargeBet(); if (bet === null) return; }
      catch (e) { haptic("error"); return ui.error(e.message); }

      busy = true; ui.busy(true); ui.result(""); ui.setOutcome(null);
      haptic("medium");
      let pos = 3;
      const path = [];
      for (let r = 0; r < 6; r++) {
        pos += Math.random() < 0.5 ? -0.5 : 0.5;
        path.push(pos);
      }
      const slotIdx = Math.max(0, Math.min(6, Math.round(pos)));
      let lastRow = -1;
      await pool.run(950, (t) => {
        const step = Math.min(5.99, t * 6);
        const idx = Math.floor(step);
        const frac = step - idx;
        const p0 = path[idx], p1 = path[idx + 1];
        const bx = size / 2 + ((p0 + (p1 - p0) * frac) - 3) * 24;
        const by = 22 + step * 26 - Math.sin(frac * Math.PI) * 6;
        drawBoard(bx, by);
        particles.burst(bx, by + 3, {
          count: 1, color: "#00E676", speed: 1.5, spread: 1.2,
          angle: Math.PI / 2, gravity: 0.02, life: 14, size: 2.5, shape: "circle",
        });
        if (Math.floor(step) !== lastRow) {
          lastRow = Math.floor(step);
          haptic("light");
        }
      });
      if (destroyed) return;
      const slot = SLOTS[slotIdx];
      const win = slot.mult >= 1;
      if (win) {
        const sx = 12 + (slotIdx + 0.5) * ((size - 24) / SLOTS.length);
        particles.burst(sx, size - 20, {
          count: 24, color: "#00E676", speed: 4, life: 40, size: 4,
        });
      }
      const payout = await creditWin(bet, slot.mult, "Plinko");
      haptic(win ? "success" : "error");
      ui.setOutcome(win ? "win" : "lose");
      ui.info(`Шарик упал в ${slot.label}`);
      ui.result(resultHTML(win, payout, { freePlay }));
      attachRetry(() => drawBoard());
      busy = false; ui.busy(false);
    });
  }

  /* ============ 4. HI-LO ============ */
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
    function cardLabel(v) { return { 11: "J", 12: "Q", 13: "K", 14: "A" }[v] || String(v); }
    function drawCard(val, glow = null, scale = 1) {
      const colors = palette();
      c.clearRect(0, 0, size, size);
      const w = 104 * scale, h = 148 * scale;
      roundRectPath(c, size / 2 - w / 2, size / 2 - h / 2, w, h, 16);
      c.fillStyle = colors.elevated; c.fill();
      c.lineWidth = 2;
      c.strokeStyle = glow || colors.border;
      if (glow) { c.shadowColor = glow; c.shadowBlur = 16; }
      c.stroke(); c.shadowBlur = 0;
      c.fillStyle = glow || colors.text;
      c.font = `800 ${Math.round(46 * scale)}px 'JetBrains Mono', monospace`;
      c.textAlign = "center"; c.textBaseline = "middle";
      c.fillText(cardLabel(val), size / 2, size / 2);
      particles.update(); particles.draw(c);
    }
    drawCard(current);

    ui.onGo(async () => {
      if (busy) return;
      if (!dir) { haptic("warning"); return ui.error("Выберите ▲ Выше или ▼ Ниже"); }
      ui.error("");
      let bet = 0;
      try { bet = await chargeBet(); if (bet === null) return; }
      catch (e) { haptic("error"); return ui.error(e.message); }
      busy = true; ui.busy(true); ui.result(""); ui.setOutcome(null);
      haptic("medium");
      await pool.run(450, (t) => drawCard(2 + (Math.floor(t * 20) % 13)));
      let next = 2 + Math.floor(Math.random() * 13);
      if (next === current) next = current === 14 ? 13 : current + 1;
      const win = dir === "hi" ? next > current : next < current;
      const colors = palette();
      current = next;
      await pool.run(260, (t) => drawCard(current, win ? colors.accent : colors.red, easeOutBack(t)));
      if (win) {
        particles.burst(size / 2, size / 2, {
          count: 24, color: colors.accent, speed: 4, life: 40, size: 4,
        });
      }
      const payout = win ? await creditWin(bet, 1.9, "Больше/Меньше") : 0;
      haptic(win ? "success" : "error");
      ui.setOutcome(win ? "win" : "lose");
      ui.info(`Новая карта: ${cardLabel(current)}`);
      ui.result(resultHTML(win, payout, { freePlay }));
      attachRetry(() => drawCard(current));
      busy = false; ui.busy(false);
    });
  }

  /* ============ 5. РУЛЕТКА ============ */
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
        c.beginPath(); c.arc(cx, cy, 76, a0, a1);
        c.strokeStyle = i % 2 === 0 ? "#FF4D4D" : "#2B3040";
        c.lineWidth = 22; c.stroke();
      }
      c.beginPath(); c.arc(cx, cy, 44, 0, Math.PI * 2);
      c.fillStyle = resColor === "red" ? "#FF4D4D" : resColor === "black" ? "#1E212B" : colors.elevated;
      c.fill();
      c.fillStyle = "#FFFFFF";
      c.font = "800 16px system-ui";
      c.textAlign = "center"; c.textBaseline = "middle";
      c.fillText(resColor ? (resColor === "red" ? "RED" : "BLK") : "SPIN", cx, cy);
      particles.update(); particles.draw(c);
    }
    drawRoulette(0);

    ui.onGo(async () => {
      if (busy) return;
      if (!pick) { haptic("warning"); return ui.error("Выберите Красное или Чёрное"); }
      ui.error("");
      let bet = 0;
      try { bet = await chargeBet(); if (bet === null) return; }
      catch (e) { haptic("error"); return ui.error(e.message); }
      busy = true; ui.busy(true); ui.result(""); ui.setOutcome(null);
      haptic("medium");
      const landed = Math.random() < 0.5 ? "red" : "black";
      let lastTick = -1;
      await pool.run(900, (t) => {
        const rot = easeOutCubic(t) * Math.PI * 6;
        drawRoulette(rot);
        const tk = Math.floor(rot / (Math.PI / 4));
        if (tk !== lastTick) { lastTick = tk; haptic("light"); }
      });
      drawRoulette(0, landed);
      const win = landed === pick;
      if (win) {
        particles.burst(size / 2, size / 2, {
          count: 30, color: landed === "red" ? "#FF4D4D" : "#B0B4BE",
          speed: 5, life: 45, size: 4,
        });
      }
      const payout = win ? await creditWin(bet, 1.9, "Рулетка") : 0;
      haptic(win ? "success" : "error");
      ui.setOutcome(win ? "win" : "lose");
      ui.info(`Выпало: ${landed === "red" ? "Красное" : "Чёрное"}`);
      ui.result(resultHTML(win, payout, { freePlay }));
      attachRetry(() => drawRoulette(0));
      busy = false; ui.busy(false);
    });
  }

  /* ============ 6. СЕЙФ ============ */
  function setupSafe() {
    let pick = null, busy = false;
    ui.pickRoot.innerHTML = `
      <div class="pick-grid" style="grid-template-columns: repeat(4, 1fr);">
        ${[1, 2, 3, 4].map((n) => `<button class="pick-btn" data-s="${n}" type="button">#${n}</button>`).join("")}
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

    // openedIdx — что выбрал игрок; winIdx — где реально был алмаз.
    // Когда раунд завершён (openedIdx !== null):
    //   - выбранный сейф: 💎 если угадал, 🔒 если нет
    //   - секретный сейф (если не выбран): 💎 с зелёным свечением
    //   - остальные: #N
    function drawSafes(openedIdx = null, winIdx = null) {
      const colors = palette();
      c.clearRect(0, 0, size, size);
      const box = 76, gap = 16;
      const start = (size - (box * 2 + gap)) / 2;
      const revealed = openedIdx !== null;

      for (let i = 0; i < 4; i++) {
        const x = start + (i % 2) * (box + gap);
        const y = start + Math.floor(i / 2) * (box + gap);
        const num = i + 1;
        const isPicked = openedIdx === num;
        const isSecret = winIdx === num;
        const showGem = revealed && isSecret;
        const showLock = revealed && isPicked && !isSecret;

        roundRectPath(c, x, y, box, box, 14);

        if (showGem) {
          c.fillStyle = "rgba(0,230,118,0.2)";
        } else if (showLock) {
          c.fillStyle = "rgba(255,77,77,0.2)";
        } else {
          c.fillStyle = colors.elevated;
        }
        c.fill();

        c.lineWidth = 2;
        if (showGem) {
          c.strokeStyle = colors.accent;
          c.shadowColor = colors.accent;
          c.shadowBlur = 14;
        } else if (showLock) {
          c.strokeStyle = colors.red;
          c.shadowColor = colors.red;
          c.shadowBlur = 12;
        } else {
          c.strokeStyle = pick === num && !revealed ? colors.accent : colors.border;
        }
        c.stroke();
        c.shadowBlur = 0;

        c.fillStyle = colors.text;
        c.font = "800 22px system-ui";
        c.textAlign = "center"; c.textBaseline = "middle";

        let label;
        if (showGem) label = "💎";
        else if (showLock) label = "🔒";
        else label = `#${num}`;
        c.fillText(label, x + box / 2, y + box / 2);
      }
      particles.update(); particles.draw(c);
    }
    drawSafes();

    ui.onGo(async () => {
      if (busy) return;
      if (!pick) { haptic("warning"); return ui.error("Выберите номер сейфа #1–#4"); }
      ui.error("");
      let bet = 0;
      try { bet = await chargeBet(); if (bet === null) return; }
      catch (e) { haptic("error"); return ui.error(e.message); }
      busy = true; ui.busy(true); ui.result(""); ui.setOutcome(null);
      haptic("medium");
      const secret = 1 + Math.floor(Math.random() * 4);
      await pool.run(400, () => drawSafes());
      const win = pick === secret;
      drawSafes(pick, secret);
      if (win) {
        particles.burst(size / 2, size / 2, {
          count: 36, color: "#00E676", speed: 5, life: 45, size: 4,
        });
      } else {
        shaker.shake(10);
      }
      const payout = win ? await creditWin(bet, 3.8, "Взлом сейфа") : 0;
      haptic(win ? "success" : "error");
      ui.setOutcome(win ? "win" : "lose");
      ui.info(win ? "Сейф взломан!" : `Алмаз был в сейфе #${secret}`);
      ui.result(resultHTML(win, payout, { freePlay }));
      attachRetry(() => {
        pick = null;
        ui.pickRoot.querySelectorAll(".pick-btn").forEach((b) => b.classList.remove("is-active"));
        drawSafes();
      });
      busy = false; ui.busy(false);
    });
  }

  /* ============ 7. БАШНЯ (TOWER) ============ */
  function setupTower() {
    const MULT = [1.0, 1.5, 2.2, 3.2, 4.6, 6.8, 10.0, 15.0];
    const MAX_FLOOR = 8;
    let floor = 0, dir = null, busy = false, activeBet = 0;

    function goLabel() {
      if (floor === 0) return freePlay ? "Начать подъём" : "Ставка и вверх";
      return "Продолжить подъём";
    }

    ui.setGoText(goLabel());
    ui.info("Угадай безопасную дверь и поднимайся выше");

    function renderPick() {
      const mult = MULT[Math.min(floor, MULT.length - 1)];
      ui.pickRoot.innerHTML = `
        <div class="pick-grid">
          <button class="pick-btn" data-d="left" type="button">◀ Дверь A</button>
          <button class="pick-btn" data-d="right" type="button">Дверь B ▶</button>
          ${floor > 0 ? `<button class="pick-btn pick-btn--wide" data-cashout="1" type="button">💰 Забрать ×${mult}</button>` : ""}
        </div>`;
      dir = null;
      ui.setGoText(goLabel());
    }
    renderPick();

    ui.pickRoot.addEventListener("click", (e) => {
      if (busy) return;
      const cash = e.target.closest("[data-cashout]");
      if (cash && floor > 0) { haptic("medium"); return doCashout(); }
      const btn = e.target.closest("[data-d]");
      if (!btn) return;
      haptic("light");
      ui.pickRoot.querySelectorAll(".pick-btn").forEach((b) => b.classList.remove("is-active"));
      btn.classList.add("is-active");
      dir = btn.dataset.d;
    });

    function drawTower(cur = 0, exploded = false) {
      const colors = palette();
      c.clearRect(0, 0, size, size);
      c.save();
      shaker.apply(c);
      for (let i = 0; i < MAX_FLOOR; i++) {
        const y = size - 24 - i * 22;
        const w = 50 + i * 6;
        const x = (size - w) / 2;
        const active = i < cur;
        roundRectPath(c, x, y - 16, w, 18, 5);
        c.fillStyle = active ? "rgba(0,230,118,0.25)" : colors.elevated;
        c.fill();
        c.strokeStyle = active ? colors.accent : colors.border;
        c.lineWidth = 1.5; c.stroke();
        if (i === cur - 1 && active) {
          c.fillStyle = colors.accent;
          c.font = "800 11px 'JetBrains Mono', monospace";
          c.textAlign = "center"; c.textBaseline = "middle";
          c.fillText(`×${MULT[i]}`, size / 2, y - 7);
        }
      }
      const yy = size - 24 - Math.min(MAX_FLOOR - 1, cur) * 22 - 28;
      c.font = "22px system-ui"; c.textAlign = "center"; c.textBaseline = "middle";
      c.fillText(exploded ? "💥" : "🧗", size / 2, yy);
      c.fillStyle = colors.text;
      c.font = "800 22px 'JetBrains Mono', monospace";
      c.textAlign = "left"; c.textBaseline = "top";
      c.fillText(`Этаж ${cur}/${MAX_FLOOR}`, 12, 12);
      particles.update(); particles.draw(c);
      c.restore();
    }
    drawTower(0);

    async function doCashout() {
      if (floor < 1 || busy) return;
      busy = true; ui.busy(true);
      const mult = MULT[Math.min(floor, MULT.length - 1)];
      const payout = await creditWin(activeBet, mult, "Башня");
      haptic("success"); ui.setOutcome("win");
      particles.burst(size / 2, size / 2, {
        count: 32, color: "#00E676", speed: 5, life: 45, size: 4,
      });
      ui.info(`Забрали ×${mult}!`);
      ui.result(resultHTML(true, payout, { freePlay }));
      floor = 0; activeBet = 0;
      renderPick(); drawTower(0);
      attachRetry(() => { floor = 0; activeBet = 0; drawTower(0); renderPick(); });
      busy = false; ui.busy(false);
    }

    ui.onGo(async () => {
      if (busy) return;
      if (!dir) { haptic("warning"); return ui.error("Выберите дверь A или B"); }
      ui.error("");
      if (floor === 0) {
        try {
          const bet = await chargeBet();
          if (bet === null) return;
          activeBet = bet;
        } catch (e) { haptic("error"); return ui.error(e.message); }
      }
      busy = true; ui.busy(true); ui.result(""); ui.setOutcome(null);
      const safe = Math.random() < 0.5 ? "left" : "right";
      const ok = safe === dir;
      await pool.run(250, () => drawTower(floor + (ok ? 1 : 0), !ok));
      if (!ok) {
        shaker.shake(14);
        haptic("error");
        particles.burst(size / 2, size - 40 - floor * 22, {
          count: 30, color: "#FF4D4D", speed: 5, life: 45, size: 4,
        });
        ui.setOutcome("lose");
        ui.info("Не та дверь! Вы упали.");
        ui.result(resultHTML(false, 0, { freePlay }));
        floor = 0; activeBet = 0;
        renderPick(); drawTower(0);
        attachRetry(() => { floor = 0; activeBet = 0; drawTower(0); renderPick(); });
        busy = false; ui.busy(false);
        return;
      }
      floor++;
      haptic("medium");
      drawTower(floor);
      if (floor >= MAX_FLOOR) {
        const mult = MULT[MULT.length - 1];
        const payout = await creditWin(activeBet, mult, "Башня");
        haptic("success"); ui.setOutcome("win");
        particles.burst(size / 2, 40, {
          count: 40, color: "#00E676", speed: 6, life: 50, size: 4,
        });
        ui.info(`Верхушка! ×${mult}`);
        ui.result(resultHTML(true, payout, { freePlay }));
        floor = 0; activeBet = 0;
        renderPick(); drawTower(0);
        attachRetry(() => { floor = 0; activeBet = 0; drawTower(0); renderPick(); });
        busy = false; ui.busy(false);
        return;
      }
      const mult = MULT[floor];
      ui.info(`Этаж ${floor} · ×${mult}. Продолжай или забирай.`);
      renderPick();
      busy = false; ui.busy(false);
    });
    return () => cancelAnimationFrame(raf);
  }

  /* ============ 8. КНБ ============ */
  function setupRps() {
    const ICONS = { rock: "🪨", paper: "📄", scissors: "✂️" };
    const BEATS = { rock: "scissors", paper: "rock", scissors: "paper" };
    let pick = null, busy = false;

    ui.pickRoot.innerHTML = `
      <div class="pick-grid" style="grid-template-columns: repeat(3, 1fr);">
        <button class="pick-btn" data-r="rock" type="button">🪨</button>
        <button class="pick-btn" data-r="paper" type="button">📄</button>
        <button class="pick-btn" data-r="scissors" type="button">✂️</button>
      </div>`;
    ui.setGoText(freePlay ? "Бросить вызов" : "Сделать ставку");
    ui.info("Камень побеждает ножницы, ножницы — бумагу, бумага — камень");

    ui.pickRoot.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-r]");
      if (!btn || busy) return;
      haptic("light");
      ui.pickRoot.querySelectorAll(".pick-btn").forEach((b) => b.classList.remove("is-active"));
      btn.classList.add("is-active");
      pick = btn.dataset.r;
    });

    function drawRps(me, opp, glow = null) {
      const colors = palette();
      c.clearRect(0, 0, size, size);
      c.font = "800 14px system-ui";
      c.textAlign = "center"; c.textBaseline = "top";
      c.fillStyle = colors.secondary;
      c.fillText("ВЫ", size * 0.28, 16);
      c.fillText("СОПЕРНИК", size * 0.72, 16);

      const drawHand = (x, icon, glowColor) => {
        c.font = "68px system-ui";
        c.textAlign = "center"; c.textBaseline = "middle";
        if (glowColor) { c.shadowColor = glowColor; c.shadowBlur = 20; }
        c.fillText(icon || "❔", x, size / 2 + 4);
        c.shadowBlur = 0;
      };
      drawHand(size * 0.28, ICONS[me] || "❔", glow === "win" ? colors.accent : glow === "lose" ? colors.red : null);
      drawHand(size * 0.72, ICONS[opp] || "❔", glow === "lose" ? colors.accent : glow === "win" ? colors.red : null);
      particles.update(); particles.draw(c);
    }
    drawRps(null, null);

    ui.onGo(async () => {
      if (busy) return;
      if (!pick) { haptic("warning"); return ui.error("Выберите камень, бумагу или ножницы"); }
      ui.error("");
      let bet = 0;
      try { bet = await chargeBet(); if (bet === null) return; }
      catch (e) { haptic("error"); return ui.error(e.message); }

      busy = true; ui.busy(true); ui.result(""); ui.setOutcome(null);
      haptic("medium");

      const keys = Object.keys(ICONS);
      let lastIdx = -1;
      await pool.run(700, (progress) => {
        const idx = Math.floor(progress * 20) % 3;
        drawRps(keys[idx], keys[(idx + 1) % 3]);
        if (idx !== lastIdx) { lastIdx = idx; haptic("light"); }
      });

      const opp = keys[Math.floor(Math.random() * 3)];
      let win = false, tie = false;
      if (pick === opp) tie = true;
      else if (BEATS[pick] === opp) win = true;

      let payout = 0;
      if (tie) {
        payout = await refundBet(bet);
      } else if (win) {
        payout = await creditWin(bet, 1.9, "КНБ");
      }

      await pool.run(200, () => drawRps(pick, opp, win ? "win" : tie ? null : "lose"));
      if (win) {
        particles.burst(size * 0.28, size / 2, {
          count: 30, color: "#00E676", speed: 5, life: 45, size: 4,
        });
      }

      haptic(win ? "success" : tie ? "light" : "error");
      ui.setOutcome(win ? "win" : tie ? null : "lose");
      ui.info(
        win  ? `Победа! ${ICONS[pick]} бьёт ${ICONS[opp]}`
             : tie ? "Ничья — ставка возвращена"
             : `Проигрыш. ${ICONS[opp]} бьёт ${ICONS[pick]}`
      );
      ui.result(resultHTML(win, payout, { freePlay, tie }));
      attachRetry(() => drawRps(null, null));
      busy = false; ui.busy(false);
    });
  }

  /* ============ 9. ПЕНАЛЬТИ ============ */
  function setupPenalty() {
    let pick = null, busy = false;
    const ZONES = ["TL", "TM", "TR", "BL", "BM", "BR"];
    ui.pickRoot.innerHTML = `
      <div class="pick-grid" style="grid-template-columns: repeat(3, 1fr);">
        <button class="pick-btn" data-z="TL" type="button">↖</button>
        <button class="pick-btn" data-z="TM" type="button">↑</button>
        <button class="pick-btn" data-z="TR" type="button">↗</button>
        <button class="pick-btn" data-z="BL" type="button">↙</button>
        <button class="pick-btn" data-z="BM" type="button">↓</button>
        <button class="pick-btn" data-z="BR" type="button">↘</button>
      </div>`;
    ui.setGoText(freePlay ? "Ударить" : "Ставка и удар");
    ui.info("Ударь в угол, который не угадает вратарь (×1.90)");

    ui.pickRoot.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-z]");
      if (!btn || busy) return;
      haptic("light");
      ui.pickRoot.querySelectorAll(".pick-btn").forEach((b) => b.classList.remove("is-active"));
      btn.classList.add("is-active");
      pick = btn.dataset.z;
    });

    function zonePos(z) {
      const xMap = { TL: 0.28, TM: 0.5, TR: 0.72 };
      const yMap = { T: 0.32, B: 0.62 };
      return { x: size * xMap["T" + z[1]], y: size * yMap[z[0]] };
    }

    function drawField(ballPos = null, gkZone = null) {
      const colors = palette();
      c.clearRect(0, 0, size, size);
      c.strokeStyle = colors.border; c.lineWidth = 4;
      c.strokeRect(size * 0.15, size * 0.22, size * 0.7, size * 0.55);
      c.strokeStyle = "rgba(255,255,255,0.1)"; c.lineWidth = 1;
      for (let i = 1; i < 6; i++) {
        const x = size * 0.15 + (size * 0.7 / 6) * i;
        c.beginPath(); c.moveTo(x, size * 0.22); c.lineTo(x, size * 0.77); c.stroke();
      }
      const gkPos = gkZone ? zonePos(gkZone) : { x: size * 0.5, y: size * 0.5 };
      c.font = "40px system-ui"; c.textAlign = "center"; c.textBaseline = "middle";
      c.fillText("🧤", gkPos.x, gkPos.y);

      if (ballPos) {
        c.shadowColor = "#FFFFFF"; c.shadowBlur = 12;
        c.font = "22px system-ui";
        c.fillText("⚽", ballPos.x, ballPos.y);
        c.shadowBlur = 0;
      }
      particles.update(); particles.draw(c);
    }
    drawField();

    ui.onGo(async () => {
      if (busy) return;
      if (!pick) { haptic("warning"); return ui.error("Выберите угол ворот"); }
      ui.error("");
      let bet = 0;
      try { bet = await chargeBet(); if (bet === null) return; }
      catch (e) { haptic("error"); return ui.error(e.message); }
      busy = true; ui.busy(true); ui.result(""); ui.setOutcome(null);
      haptic("medium");
      const gk = ZONES[Math.floor(Math.random() * ZONES.length)];
      const start = { x: size / 2, y: size - 20 };
      const target = zonePos(pick);
      let lastTick = 0;
      await pool.run(600, (p) => {
        const t = easeOutCubic(p);
        const bx = start.x + (target.x - start.x) * t;
        const by = start.y + (target.y - start.y) * t - Math.sin(t * Math.PI) * 40;
        drawField({ x: bx, y: by }, gk);
        if (Math.floor(p * 10) !== lastTick) { lastTick = Math.floor(p * 10); haptic("light"); }
      });
      const win = pick !== gk;
      await pool.run(200, () => drawField(target, gk));
      if (win) {
        particles.burst(target.x, target.y, {
          count: 32, color: "#00E676", speed: 5, life: 45, size: 4,
        });
      } else {
        shaker.shake(10);
      }
      const payout = win ? await creditWin(bet, 1.9, "Пенальти") : 0;
      haptic(win ? "success" : "error");
      ui.setOutcome(win ? "win" : "lose");
      ui.info(win ? "ГОЛ!" : "Вратарь угадал!");
      ui.result(resultHTML(win, payout, { freePlay }));
      attachRetry(() => drawField());
      busy = false; ui.busy(false);
    });
  }

  /* ============ 10. ДЖЕКПОТ (WHEEL X100) ============ */
  function setupJackpot() {
    const SECTORS = [
      { label: "×0",   mult: 0,   color: "#1E212B" },
      { label: "×1.2", mult: 1.2, color: "#2AABEE" },
      { label: "×0",   mult: 0,   color: "#1E212B" },
      { label: "×2",   mult: 2,   color: "#00E676" },
      { label: "×0",   mult: 0,   color: "#1E212B" },
      { label: "×5",   mult: 5,   color: "#F5B301" },
      { label: "×0",   mult: 0,   color: "#1E212B" },
      { label: "×10",  mult: 10,  color: "#FF9800" },
      { label: "×0",   mult: 0,   color: "#1E212B" },
      { label: "×1.5", mult: 1.5, color: "#2AABEE" },
      { label: "×0",   mult: 0,   color: "#1E212B" },
      { label: "×100", mult: 100, color: "#FF4D4D" },
    ];
    let angle = 0, busy = false, lastTick = 0;
    ui.setGoText(freePlay ? "Испытать удачу" : "Крутить за ставку");
    ui.info("🎰 Джекпот ×100 в красном секторе!");

    function drawWheel(rot, glowIdx = -1) {
      const colors = palette();
      const cx = size / 2, cy = size / 2 + 6, r = 84;
      const step = (Math.PI * 2) / SECTORS.length;
      c.clearRect(0, 0, size, size);

      SECTORS.forEach((s, i) => {
        const a0 = rot + i * step, a1 = a0 + step;
        c.beginPath(); c.moveTo(cx, cy); c.arc(cx, cy, r, a0, a1); c.closePath();
        c.fillStyle = s.color; c.fill();
        if (i === glowIdx) { c.shadowColor = s.color; c.shadowBlur = 24; }
        c.strokeStyle = colors.bg; c.lineWidth = 2; c.stroke();
        c.shadowBlur = 0;

        c.save();
        c.translate(cx, cy); c.rotate(a0 + step / 2);
        c.fillStyle = s.mult > 0 ? "#0D0E12" : "#8A8F9E";
        c.font = "800 11px 'JetBrains Mono', monospace";
        c.textAlign = "right"; c.textBaseline = "middle";
        c.fillText(s.label, r - 10, 0);
        c.restore();
      });
      c.beginPath(); c.arc(cx, cy, 22, 0, Math.PI * 2);
      c.fillStyle = "#0D0E12"; c.fill();
      c.strokeStyle = "#F5B301"; c.lineWidth = 3; c.stroke();
      c.fillStyle = "#F5B301"; c.font = "20px system-ui";
      c.textAlign = "center"; c.textBaseline = "middle";
      c.fillText("🎰", cx, cy);

      c.beginPath();
      c.moveTo(cx - 9, 10); c.lineTo(cx + 9, 10); c.lineTo(cx, 26); c.closePath();
      c.fillStyle = "#FFFFFF"; c.fill();
      particles.update(); particles.draw(c);
    }
    drawWheel(0);

    ui.onGo(async () => {
      if (busy) return;
      ui.error("");
      let bet = 0;
      try { bet = await chargeBet(); if (bet === null) return; }
      catch (e) { haptic("error"); return ui.error(e.message); }
      busy = true; ui.busy(true); ui.result(""); ui.setOutcome(null);
      haptic("medium");
      const weights = SECTORS.map((s) => {
        if (s.mult === 0) return 45;
        if (s.mult === 100) return 0.5;
        if (s.mult === 10) return 1;
        if (s.mult === 5) return 2;
        return 8;
      });
      const total = weights.reduce((a, b) => a + b, 0);
      let r = Math.random() * total, targetIdx = 0;
      for (let i = 0; i < weights.length; i++) {
        r -= weights[i];
        if (r <= 0) { targetIdx = i; break; }
      }
      const step = (Math.PI * 2) / SECTORS.length;
      const targetAngle = -Math.PI / 2 - (targetIdx + 0.5) * step + Math.PI * 14;
      const startAngle = angle % (Math.PI * 2);
      await pool.run(2200, (t) => {
        angle = startAngle + (targetAngle - startAngle) * easeOutCubic(t);
        drawWheel(angle);
        if (Math.floor(angle / (Math.PI / 3)) !== lastTick) {
          lastTick = Math.floor(angle / (Math.PI / 3));
          haptic("light");
        }
      });
      if (destroyed) return;
      const hit = SECTORS[targetIdx];
      const win = hit.mult >= 1;
      drawWheel(angle, targetIdx);
      if (hit.mult === 100) {
        shaker.shake(18);
        particles.burst(size / 2, size / 2, {
          count: 80, color: "#FF4D4D", speed: 8, life: 60, size: 6,
        });
        haptic("heavy");
      } else if (win) {
        particles.burst(size / 2, size / 2, {
          count: 32, color: hit.color, speed: 5, life: 45, size: 4,
        });
      }
      const payout = await creditWin(bet, hit.mult, hit.mult === 100 ? "ДЖЕКПОТ ×100" : "Джекпот-колесо");
      haptic(win ? "success" : "error");
      ui.setOutcome(win ? "win" : "lose");
      ui.info(hit.mult === 100 ? `🎉 ДЖЕКПОТ ×100!` : `Выпало: ${hit.label}`);
      ui.result(resultHTML(win, payout, { freePlay }));
      attachRetry(() => drawWheel(0));
      busy = false; ui.busy(false);
    });
  }

  /* ============ 11. БЛЭКДЖЕК (21) ============ */
  function setupBlackjack() {
    let pick = null, busy = false;
    let playerHand = [], dealerHand = [], deck = [], inRound = false, activeBet = 0;

    ui.pickRoot.innerHTML = `
      <div class="pick-grid">
        <button class="pick-btn pick-btn--wide" data-b="hit" type="button">➕ Ещё</button>
        <button class="pick-btn pick-btn--wide" data-b="stand" type="button">✋ Хватит</button>
      </div>`;
    ui.setGoText(freePlay ? "Раздать" : "Ставка и раздача");
    ui.info("Наберите ближе к 21, чем дилер (×1.90)");

    ui.pickRoot.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-b]");
      if (!btn || busy) return;
      haptic("light");
      ui.pickRoot.querySelectorAll(".pick-btn").forEach((b) => b.classList.remove("is-active"));
      btn.classList.add("is-active");
      pick = btn.dataset.b;
    });

    function makeDeck() {
      const d = [];
      for (let s = 0; s < 4; s++) for (let v = 2; v <= 14; v++) d.push(v);
      for (let i = d.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [d[i], d[j]] = [d[j], d[i]];
      }
      return d;
    }
    function cardLabel(v) { return { 11: "J", 12: "Q", 13: "K", 14: "A" }[v] || String(v); }
    function handValue(hand) {
      let total = 0, aces = 0;
      for (const v of hand) {
        if (v === 14) { total += 11; aces++; }
        else if (v >= 10) total += 10;
        else total += v;
      }
      while (total > 21 && aces > 0) { total -= 10; aces--; }
      return total;
    }
    function drawCard(x, y, v, hidden = false, glow = null) {
      const colors = palette();
      const w = 56, h = 82;
      roundRectPath(c, x - w / 2, y - h / 2, w, h, 8);
      c.fillStyle = hidden ? "#1A1D26" : colors.elevated; c.fill();
      c.lineWidth = 1.5;
      c.strokeStyle = glow || colors.border;
      if (glow) { c.shadowColor = glow; c.shadowBlur = 12; }
      c.stroke(); c.shadowBlur = 0;
      if (!hidden) {
        c.fillStyle = colors.text;
        c.font = "800 22px 'JetBrains Mono', monospace";
        c.textAlign = "center"; c.textBaseline = "middle";
        c.fillText(cardLabel(v), x, y);
      } else {
        c.fillStyle = colors.secondary;
        c.font = "22px system-ui";
        c.textAlign = "center"; c.textBaseline = "middle";
        c.fillText("🂠", x, y);
      }
    }
    function drawTable(reveal = false, glow = null) {
      const colors = palette();
      c.clearRect(0, 0, size, size);
      c.fillStyle = colors.secondary;
      c.font = "800 12px system-ui";
      c.textAlign = "left"; c.textBaseline = "top";
      c.fillText(`ДИЛЕР: ${reveal ? handValue(dealerHand) : "?"}`, 12, 12);
      c.fillText(`ВЫ: ${handValue(playerHand)}`, 12, size - 22);

      dealerHand.forEach((v, i) => {
        drawCard(size / 2 - 60 + i * 42, 60, v, !reveal && i === 1);
      });
      playerHand.forEach((v, i) => {
        drawCard(size / 2 - 60 + i * 42, size - 70, v, false, glow);
      });
      particles.update(); particles.draw(c);
    }
    drawTable();

    async function dealCard(who) {
      const v = deck.pop();
      if (who === "player") playerHand.push(v);
      else dealerHand.push(v);
      haptic("light");
      await pool.run(280, (p) => drawTable(false, easeOutBack(p) > 0.5 ? palette().accent : null));
      if (who === "player") {
        await pool.run(200, (p) => drawTable(false, `rgba(0,230,118,${p * 0.6})`));
      }
    }

    async function finishRound(win, tie, payout, reason) {
      await pool.run(300, () => drawTable(true));
      if (win) {
        particles.burst(size / 2, size / 2, {
          count: 34, color: "#00E676", speed: 5, life: 45, size: 4,
        });
        shaker.shake(6);
      } else if (!tie) {
        shaker.shake(8);
      }
      haptic(win ? "success" : tie ? "light" : "error");
      ui.setOutcome(win ? "win" : tie ? null : "lose");
      ui.info(reason);
      ui.result(resultHTML(win, payout, { freePlay, tie }));
      attachRetry(() => { inRound = false; playerHand = []; dealerHand = []; drawTable(); });
      busy = false; ui.busy(false);
      inRound = false;
    }

    ui.onGo(async () => {
      if (busy) return;
      ui.error("");
      if (!inRound) {
        let bet = 0;
        try { bet = await chargeBet(); if (bet === null) return; }
        catch (e) { haptic("error"); return ui.error(e.message); }
        activeBet = bet;
        deck = makeDeck();
        playerHand = []; dealerHand = [];
        inRound = true;
        busy = true; ui.busy(true); ui.result(""); ui.setOutcome(null);
        haptic("medium");
        await dealCard("player");
        await dealCard("dealer");
        await dealCard("player");
        await dealCard("dealer");
        const pv = handValue(playerHand);
        if (pv === 21) {
          const payout = await creditWin(activeBet, 2.5, "Блэкджек");
          return finishRound(true, false, payout, "Блэкджек! ×2.5");
        }
        ui.setGoText("Выберите: Ещё / Хватит");
        ui.info(`У вас ${pv}. Берите ещё или остановитесь.`);
        busy = false; ui.busy(false);
        return;
      }

      if (!pick) { haptic("warning"); return ui.error("Выберите: Ещё или Хватит"); }
      busy = true; ui.busy(true);
      const action = pick;
      pick = null;
      ui.pickRoot.querySelectorAll(".pick-btn").forEach((b) => b.classList.remove("is-active"));

      if (action === "hit") {
        await dealCard("player");
        const pv = handValue(playerHand);
        if (pv > 21) {
          return finishRound(false, false, 0, `Перебор! ${pv}`);
        }
        if (pv === 21) {
          ui.setGoText("Хватит");
          ui.info("21! Нажмите Хватит для сравнения.");
          busy = false; ui.busy(false);
          return;
        }
        ui.info(`У вас ${pv}. Ещё или Хватит?`);
        busy = false; ui.busy(false);
        return;
      }

      // stand
      let dv = handValue(dealerHand);
      while (dv < 17) {
        await dealCard("dealer");
        dv = handValue(dealerHand);
      }
      const pv = handValue(playerHand);
      if (dv > 21) {
        const payout = await creditWin(activeBet, 1.9, "Блэкджек");
        return finishRound(true, false, payout, `Дилер перебрал (${dv})!`);
      }
      if (pv > dv) {
        const payout = await creditWin(activeBet, 1.9, "Блэкджек");
        return finishRound(true, false, payout, `Вы ${pv}, дилер ${dv}`);
      }
      if (pv === dv) {
        const refund = await refundBet(activeBet);
        return finishRound(false, true, refund, `Ничья ${pv}:${dv}`);
      }
      return finishRound(false, false, 0, `Дилер ${dv} > вас ${pv}`);
    });
  }

  /* ============ 12. НАПЁРСТКИ ============ */
  function setupThimbles() {
    let pick = null, busy = false;
    const CUPS = 3;

    ui.pickRoot.innerHTML = `
      <div class="pick-grid" style="grid-template-columns: repeat(3, 1fr);">
        ${[0, 1, 2].map((n) => `<button class="pick-btn" data-cup="${n}" type="button">🥤 ${n + 1}</button>`).join("")}
      </div>`;
    ui.setGoText(freePlay ? "Играть" : "Ставка и игра");
    ui.info("Угадай, где шарик после перемешивания (×2.80)");

    ui.pickRoot.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-cup]");
      if (!btn || busy) return;
      haptic("light");
      ui.pickRoot.querySelectorAll(".pick-btn").forEach((b) => b.classList.remove("is-active"));
      btn.classList.add("is-active");
      pick = Number(btn.dataset.cup);
    });

    // positions[displayIdx] = cupId на этой позиции на экране
    function drawCups(positions, ballCupId = null, reveal = false) {
      const colors = palette();
      c.clearRect(0, 0, size, size);
      const cupW = 56, gap = (size - cupW * CUPS) / (CUPS + 1);
      const y = size - 60;

      positions.forEach((cupId, i) => {
        const x = gap + i * (cupW + gap) + cupW / 2;
        const isBall = reveal && ballCupId === cupId;

        if (isBall) {
          c.beginPath();
          c.arc(x, y + 26, 8, 0, Math.PI * 2);
          c.fillStyle = "#00E676";
          c.shadowColor = "#00E676";
          c.shadowBlur = 12;
          c.fill();
          c.shadowBlur = 0;
        }

        c.beginPath();
        c.moveTo(x - cupW / 2, y - 22);
        c.lineTo(x + cupW / 2, y - 22);
        c.lineTo(x + cupW / 2 - 6, y + 22);
        c.lineTo(x - cupW / 2 + 6, y + 22);
        c.closePath();
        c.fillStyle = reveal && isBall ? "rgba(0,230,118,0.3)" : colors.elevated;
        c.fill();
        c.strokeStyle = reveal && isBall ? colors.accent : colors.border;
        c.lineWidth = 2;
        c.stroke();

        c.fillStyle = colors.text;
        c.font = "800 14px system-ui";
        c.textAlign = "center"; c.textBaseline = "middle";
        c.fillText(`🥤 ${cupId + 1}`, x, y);
      });
      particles.update(); particles.draw(c);
    }
    drawCups([0, 1, 2]);

    ui.onGo(async () => {
      if (busy) return;
      if (pick === null) { haptic("warning"); return ui.error("Выберите стакан"); }
      ui.error("");
      let bet = 0;
      try { bet = await chargeBet(); if (bet === null) return; }
      catch (e) { haptic("error"); return ui.error(e.message); }

      busy = true; ui.busy(true); ui.result(""); ui.setOutcome(null);
      haptic("medium");

      const ballCupId = Math.floor(Math.random() * CUPS);
      let positions = [0, 1, 2];

      // Фаза 1: показать шарик под стаканом
      ui.info("Запомни, где шарик!");
      await pool.run(700, (p) => {
        if (p < 0.7) drawCups(positions, ballCupId, true);
        else drawCups(positions, null, false);
      });

      // Фаза 2: перемешивание — 4 свапа
      ui.info("Мешаем…");
      const swaps = 4;
      let applied = 0;
      await pool.run(1200, (p) => {
        const stepCount = Math.floor(p * swaps);
        while (applied < stepCount) {
          const a = Math.floor(Math.random() * CUPS);
          let b = Math.floor(Math.random() * CUPS);
          while (b === a) b = Math.floor(Math.random() * CUPS);
          [positions[a], positions[b]] = [positions[b], positions[a]];
          applied++;
          haptic("light");
        }
        drawCups(positions, null, false);
      });

      // Фаза 3: reveal
      const ballDisplayIdx = positions.indexOf(ballCupId);
      drawCups(positions, ballCupId, true);

      const win = pick === ballDisplayIdx;
      if (win) {
        const gap = (size - 56 * CUPS) / (CUPS + 1);
        const bx = gap + ballDisplayIdx * (56 + gap) + 28;
        particles.burst(bx, size - 40, {
          count: 32, color: "#00E676", speed: 5, life: 45, size: 4,
        });
      } else {
        shaker.shake(10);
      }

      const payout = win ? await creditWin(bet, 2.8, "Напёрстки") : 0;
      haptic(win ? "success" : "error");
      ui.setOutcome(win ? "win" : "lose");
      ui.info(win ? "Угадал! 🎉" : `Шарик был под стаканом ${ballDisplayIdx + 1}`);
      ui.result(resultHTML(win, payout, { freePlay }));
      attachRetry(() => {
        pick = null;
        ui.pickRoot.querySelectorAll(".pick-btn").forEach((b) => b.classList.remove("is-active"));
        drawCups([0, 1, 2]);
      });
      busy = false; ui.busy(false);
    });
  }

  return {
    destroy() {
      destroyed = true;
      pool.cancelAll();
      cancelAnimationFrame(raf);
      particles.clear();
      cleanup?.();
    },
  };
}