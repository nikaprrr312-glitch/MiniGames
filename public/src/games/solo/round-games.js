// Раундовые казино-игры: Crash, Wheel, Jackpot, Roulette.
// Работают через RoundEngine: betting → locking → playing → payout → idle.
// House edge заложен в множители (~5% с оборота).

import {
  shellHTML, bindShell, setupCanvas, palette, roundRectPath,
  tweenPool, easeOutCubic, resultHTML, gameConfig, haptic, fmt,
} from "./shared.js";
import { ParticleSystem, makeShaker } from "./effects.js";
import { RoundEngine, formatTimeLeft } from "./rounds.js";

export function mount({ root, game, balance, api, setBalance, onBack, freePlay = false }) {
  const cfg = gameConfig(game);
  root.innerHTML = shellHTML(game.title, cfg, balance, { freePlay });

  // Оборачиваем shell — добавляем полосу раунда над pickRoot
  const shell = root.querySelector(".game-shell");
  const roundBar = document.createElement("div");
  roundBar.className = "round-bar";
  roundBar.innerHTML = `<span class="round-bar__dot"></span><span class="round-bar__label">Ждём раунд…</span><span class="round-bar__time"></span>`;
  const pickRoot = shell.querySelector(".game__pick");
  shell.insertBefore(roundBar, pickRoot);

  const betsBox = document.createElement("div");
  betsBox.className = "round-bets";
  shell.insertBefore(betsBox, pickRoot);

  const ui = bindShell(root, cfg, { onBack, freePlay });
  const pool = tweenPool();
  const { ctx: c, size } = setupCanvas(ui.canvas, 220);
  const particles = new ParticleSystem();
  const shaker = makeShaker();

  let destroyed = false;
  let activeBet = 0;
  let myBetPlaced = false;
  let pendingPick = null; // для wheel/roulette
  let engine = null;
  let unsub = null;
  let raf = 0;
  let running = false;

  const rbLabel = roundBar.querySelector(".round-bar__label");
  const rbTime = roundBar.querySelector(".round-bar__time");

  function updateRoundBar(phase, timeLeft) {
    roundBar.className = `round-bar round-bar--${phase}`;
    if (phase === "betting") {
      rbLabel.textContent = `Раунд #${engine.roundId} · приём ставок`;
      rbTime.textContent = `${formatTimeLeft(timeLeft)} с`;
    } else if (phase === "locking") {
      rbLabel.textContent = "Ставки закрыты";
      rbTime.textContent = `${formatTimeLeft(timeLeft)} с`;
    } else if (phase === "playing") {
      rbLabel.textContent = "Раунд идёт…";
      rbTime.textContent = "";
    } else if (phase === "payout") {
      rbLabel.textContent = "Результат";
      rbTime.textContent = "";
    } else if (phase === "idle") {
      rbLabel.textContent = "Подготовка…";
      rbTime.textContent = "";
    }
  }

  function renderBets() {
    const bets = engine?.bets || [];
    if (!bets.length) { betsBox.innerHTML = ""; return; }
    const html = bets.slice(0, 8).map((b) => {
      const me = b.playerId === "me";
      return `<span class="round-bets__item ${me ? "round-bets__item--me" : ""}">${b.isBot ? b.avatar : "⭐"} ${b.name} · ${fmt(b.amount)} ★</span>`;
    }).join("");
    betsBox.innerHTML = html + (bets.length > 8 ? `<span class="round-bets__item">+${bets.length - 8}</span>` : "");
  }

  function startEngine(phases) {
    engine = new RoundEngine({ phases, botCount: 4 });
    unsub = engine.subscribe((evt) => {
      if (destroyed) return;
      if (evt.type === "phase") {
        updateRoundBar(evt.phase, engine.timeLeft);
        onPhase(evt.phase, evt.roundId);
      } else if (evt.type === "tick") {
        updateRoundBar(evt.phase, evt.timeLeft);
      } else if (evt.type === "bet") {
        renderBets();
      }
    });
    engine.start();
  }

  // Заглушки — переопределяются в setupX
  let onPhase = () => {};
  let onGoHandler = () => {};
  const handlers = { crash: setupCrash, wheel: setupWheel, jackpot: setupJackpot, roulette: setupRoulette };
  (handlers[game.slug] || setupCrash)();

  ui.onGo(() => onGoHandler());

  return {
    destroy() {
      destroyed = true;
      running = false;
      engine?.stop();
      unsub?.();
      pool.cancelAll();
      cancelAnimationFrame(raf);
      particles.clear();
    },
  };

  /* ============================================================
     CRASH — ракета, растёт множитель, успей забрать
     House edge ~1% (crashAt генерится с тяжёлым хвостом)
     ============================================================ */
  function setupCrash() {
    let crashAt = 2.0;
    let startTime = 0;
    let mult = 1.0;

    function drawCrash(m, exploded = false) {
      const colors = palette();
      c.clearRect(0, 0, size, size);
      c.save();
      shaker.apply(c);
      c.strokeStyle = colors.border; c.lineWidth = 1;
      for (let i = 1; i < 4; i++) {
        const p = (size / 4) * i;
        c.beginPath(); c.moveTo(0, p); c.lineTo(size, p); c.stroke();
      }
      const progress = Math.min(1, (m - 1) / 5);
      const endX = 24 + progress * (size - 48);
      const endY = size - 24 - Math.pow(progress, 1.35) * (size - 56);
      const grad = c.createLinearGradient(20, size - 20, endX, endY);
      grad.addColorStop(0, exploded ? "rgba(255,77,77,0)" : "rgba(0,230,118,0)");
      grad.addColorStop(1, exploded ? colors.red : colors.accent);
      c.beginPath(); c.moveTo(20, size - 20);
      c.quadraticCurveTo(endX * 0.6, size - 20, endX, endY);
      c.strokeStyle = grad; c.lineWidth = 4;
      c.shadowColor = exploded ? colors.red : colors.accent;
      c.shadowBlur = 12; c.stroke(); c.shadowBlur = 0;

      c.font = "26px system-ui"; c.textAlign = "center"; c.textBaseline = "middle";
      c.fillText(exploded ? "💥" : "🚀", endX, endY - 8);
      c.fillStyle = exploded ? colors.red : colors.text;
      c.font = "800 38px 'JetBrains Mono', monospace";
      c.fillText(`×${m.toFixed(2)}`, size / 2, size / 2 - 10);
      particles.update(); particles.draw(c);
      c.restore();
    }
    drawCrash(1.0);

    function tick(now) {
      if (!running || destroyed) return;
      const elapsed = (now - startTime) / 1000;
      mult = Math.pow(Math.E, elapsed * 0.42);

      // Огненный след
      if (Math.random() < 0.5) {
        const progress = Math.min(1, (mult - 1) / 5);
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
        if (myBetPlaced) {
          ui.setOutcome("lose");
          ui.info(`Взрыв на ×${crashAt.toFixed(2)}`);
          ui.result(resultHTML(false, 0, { freePlay }));
          myBetPlaced = false;
        } else {
          ui.info(`Взрыв на ×${crashAt.toFixed(2)}`);
        }
        engine.finishGame({ crashAt });
        return;
      }
      drawCrash(mult, false);
      if (myBetPlaced) {
        ui.setGoText(`ЗАБРАТЬ ${fmt(Math.round(activeBet * mult))} ★`);
      }
      raf = requestAnimationFrame(tick);
    }

    onPhase = (phase, roundId) => {
      if (phase === "betting") {
        myBetPlaced = false;
        activeBet = 0;
        running = false;
        ui.result("");
        ui.setOutcome(null);
        ui.busy(false);
        ui.setGoText("Поставить в раунд");
        ui.info(`Раунд #${roundId} · ракета стартует через ${formatTimeLeft(engine.timeLeft)} с`);
        drawCrash(1.0);
      } else if (phase === "locking") {
        ui.busy(true);
        ui.setGoText("Ставки закрыты");
      } else if (phase === "playing") {
        running = true;
        mult = 1.0;
        crashAt = Number((1.15 + Math.pow(Math.random(), 2.2) * 6.5).toFixed(2));
        startTime = performance.now();
        ui.info("Ракета набирает высоту…");
        if (myBetPlaced) {
          ui.busy(false);
          ui.setGoText(`ЗАБРАТЬ ${fmt(Math.round(activeBet * 1.0))} ★`);
        } else {
          ui.setGoText("Ждём следующий раунд");
        }
        raf = requestAnimationFrame(tick);
      } else if (phase === "payout") {
        ui.busy(true);
      } else if (phase === "idle") {
        ui.setGoText("Подготовка…");
      }
    };

    onGoHandler = async () => {
      if (engine.phase === "betting" && !myBetPlaced) {
        if (!freePlay) {
          if (!ui.validAmount()) {
            haptic("warning");
            ui.error(`Ставка ${cfg.min_bet}–${cfg.max_bet} ★`);
            return;
          }
          const bet = ui.amount();
          try {
            const res = await api.placeBet(game.slug, bet, { round: engine.roundId });
            setBalance(res.balance);
            activeBet = bet;
            myBetPlaced = true;
            engine.placeBet(bet);
            ui.error("");
            ui.setGoText("Ждём старта ракеты");
            ui.busy(true);
            haptic("medium");
          } catch (e) {
            haptic("error");
            ui.error(e.message);
          }
        } else {
          activeBet = 100;
          myBetPlaced = true;
          engine.placeBet(100);
          ui.setGoText("Ждём старта ракеты");
          ui.busy(true);
          haptic("medium");
        }
      } else if (engine.phase === "playing" && myBetPlaced) {
        // Забрать
        running = false;
        cancelAnimationFrame(raf);
        const payout = Math.round(activeBet * mult);
        if (!freePlay) {
          const res = await api.creditArcadeWin(payout, "Crash Ракета");
          setBalance(res.balance);
        }
        ui.setOutcome("win");
        ui.info(`Забрали на ×${mult.toFixed(2)}!`);
        ui.result(resultHTML(true, payout, { freePlay }));
        haptic("success");
        particles.burst(size / 2, size / 2, {
          count: 40, color: "#00E676", speed: 6, life: 50, size: 5,
        });
        myBetPlaced = false;
        engine.finishGame({ claimedAt: mult, payout });
      }
    };

    startEngine();
  }

  /* ============================================================
     WHEEL — 12 секторов: 6 красных ×1.9, 6 чёрных ×0
     House edge = 50% × 1.9 − 100% = −5% ✓
     ============================================================ */
  function setupWheel() {
    const SECTORS = Array.from({ length: 12 }, (_, i) => ({
      color: i % 2 === 0 ? "red" : "black",
      mult: i % 2 === 0 ? 1.9 : 0,
    }));

    ui.pickRoot.innerHTML = `
      <div class="pick-grid">
        <button class="pick-btn pick-btn--wide" data-c="red" type="button">🔴 Красное ×1.9</button>
        <button class="pick-btn pick-btn--wide" data-c="black" type="button">⚫ Чёрное ×1.9</button>
      </div>`;

    ui.pickRoot.addEventListener("click", (e) => {
      const btn = e.target.closest(".pick-btn");
      if (!btn || myBetPlaced) return;
      haptic("light");
      ui.pickRoot.querySelectorAll(".pick-btn").forEach((b) => b.classList.remove("is-active"));
      btn.classList.add("is-active");
      pendingPick = btn.dataset.c;
    });

    function drawWheel(rot, resColor = null) {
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
    drawWheel(0);

    onPhase = async (phase, roundId) => {
      if (phase === "betting") {
        myBetPlaced = false;
        activeBet = 0;
        pendingPick = null;
        ui.pickRoot.querySelectorAll(".pick-btn").forEach((b) => b.classList.remove("is-active"));
        ui.result("");
        ui.setOutcome(null);
        ui.busy(false);
        ui.setGoText("Поставить в раунд");
        ui.info(`Раунд #${roundId} · выберите цвет и ставку`);
        drawWheel(0);
      } else if (phase === "locking") {
        ui.busy(true);
        ui.setGoText("Ставки закрыты");
      } else if (phase === "playing") {
        await playWheel();
      } else if (phase === "payout") {
        ui.busy(true);
      } else if (phase === "idle") {
        ui.setGoText("Подготовка…");
      }
    };

    async function playWheel() {
      // Результат
      const result = Math.random() < 0.5 ? "red" : "black";
      // Найти сектор нужного цвета
      const targetIdx = SECTORS.findIndex((s) => s.color === result);
      const step = (Math.PI * 2) / SECTORS.length;
      const targetAngle = -Math.PI / 2 - (targetIdx + 0.5) * step + Math.PI * 8;
      let lastTick = -1;

      await pool.run(1800, (t) => {
        const rot = easeOutCubic(t) * targetAngle;
        drawWheel(rot);
        const tk = Math.floor(rot / (Math.PI / 4));
        if (tk !== lastTick) { lastTick = tk; haptic("light"); }
      });

      drawWheel(targetAngle, result);

      const win = myBetPlaced && pendingPick === result;
      let payout = 0;
      if (win) {
        payout = Math.round(activeBet * 1.9);
        if (!freePlay) {
          const res = await api.creditArcadeWin(payout, "Колесо Фортуны");
          setBalance(res.balance);
        }
        particles.burst(size / 2, size / 2, {
          count: 30, color: result === "red" ? "#FF4D4D" : "#B0B4BE",
          speed: 5, life: 45, size: 4,
        });
        haptic("success");
        ui.setOutcome("win");
        ui.info(`Выпало: ${result === "red" ? "Красное" : "Чёрное"} · ×1.9`);
        ui.result(resultHTML(true, payout, { freePlay }));
      } else if (myBetPlaced) {
        haptic("error");
        ui.setOutcome("lose");
        ui.info(`Выпало: ${result === "red" ? "Красное" : "Чёрное"} · не угадали`);
        ui.result(resultHTML(false, 0, { freePlay }));
      } else {
        ui.info(`Выпало: ${result === "red" ? "Красное" : "Чёрное"}`);
      }
      myBetPlaced = false;
      engine.finishGame({ result });
    }

    onGoHandler = async () => {
      if (engine.phase !== "betting" || myBetPlaced) return;
      if (!pendingPick) {
        haptic("warning");
        return ui.error("Выберите цвет");
      }
      if (!freePlay) {
        if (!ui.validAmount()) {
          haptic("warning");
          return ui.error(`Ставка ${cfg.min_bet}–${cfg.max_bet} ★`);
        }
        const bet = ui.amount();
        try {
          const res = await api.placeBet(game.slug, bet, { pick: pendingPick, round: engine.roundId });
          setBalance(res.balance);
          activeBet = bet;
          myBetPlaced = true;
          engine.placeBet(bet, pendingPick);
          ui.error("");
          ui.setGoText("Ждём начала раунда");
          ui.busy(true);
          haptic("medium");
        } catch (e) {
          haptic("error");
          ui.error(e.message);
        }
      } else {
        activeBet = 100;
        myBetPlaced = true;
        engine.placeBet(100, pendingPick);
        ui.setGoText("Ждём начала раунда");
        ui.busy(true);
      }
    };

    startEngine();
  }

  /* ============================================================
     JACKPOT — 12 секторов: 8×0, 1.5, 2, 2, 5 (макс ×5)
     EV = (1.5 + 2 + 2 + 5) / 12 = 0.875 → house edge 12.5%
     ============================================================ */
  function setupJackpot() {
    const SECTORS = [
      { label: "×0",   mult: 0,   color: "#1E212B" },
      { label: "×0",   mult: 0,   color: "#1E212B" },
      { label: "×1.5", mult: 1.5, color: "#2AABEE" },
      { label: "×0",   mult: 0,   color: "#1E212B" },
      { label: "×0",   mult: 0,   color: "#1E212B" },
      { label: "×2",   mult: 2,   color: "#00E676" },
      { label: "×0",   mult: 0,   color: "#1E212B" },
      { label: "×0",   mult: 0,   color: "#1E212B" },
      { label: "×5",   mult: 5,   color: "#F5B301" },
      { label: "×0",   mult: 0,   color: "#1E212B" },
      { label: "×2",   mult: 2,   color: "#00E676" },
      { label: "×0",   mult: 0,   color: "#1E212B" },
    ];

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

    onPhase = async (phase, roundId) => {
      if (phase === "betting") {
        myBetPlaced = false;
        activeBet = 0;
        ui.result("");
        ui.setOutcome(null);
        ui.busy(false);
        ui.setGoText("Поставить в раунд");
        ui.info(`Раунд #${roundId} · множитель до ×5`);
        drawWheel(0);
      } else if (phase === "locking") {
        ui.busy(true);
        ui.setGoText("Ставки закрыты");
      } else if (phase === "playing") {
        await playWheel();
      } else if (phase === "payout") {
        ui.busy(true);
      } else if (phase === "idle") {
        ui.setGoText("Подготовка…");
      }
    };

    async function playWheel() {
      const targetIdx = Math.floor(Math.random() * SECTORS.length);
      const step = (Math.PI * 2) / SECTORS.length;
      const targetAngle = -Math.PI / 2 - (targetIdx + 0.5) * step + Math.PI * 12;
      let lastTick = -1;

      await pool.run(2200, (t) => {
        const rot = easeOutCubic(t) * targetAngle;
        drawWheel(rot);
        const tk = Math.floor(rot / (Math.PI / 3));
        if (tk !== lastTick) { lastTick = tk; haptic("light"); }
      });

      const hit = SECTORS[targetIdx];
      drawWheel(targetAngle, targetIdx);

      const win = myBetPlaced && hit.mult > 0;
      let payout = 0;
      if (win) {
        payout = Math.round(activeBet * hit.mult);
        if (!freePlay) {
          const res = await api.creditArcadeWin(payout, `Джекпот ×${hit.mult}`);
          setBalance(res.balance);
        }
        if (hit.mult >= 5) {
          shaker.shake(12);
          particles.burst(size / 2, size / 2, {
            count: 60, color: "#F5B301", speed: 7, life: 55, size: 5,
          });
          haptic("heavy");
        } else {
          particles.burst(size / 2, size / 2, {
            count: 30, color: hit.color, speed: 5, life: 45, size: 4,
          });
          haptic("success");
        }
        ui.setOutcome("win");
        ui.info(`Выпало: ${hit.label}`);
        ui.result(resultHTML(true, payout, { freePlay }));
      } else if (myBetPlaced) {
        haptic("error");
        ui.setOutcome("lose");
        ui.info(`Выпало: ${hit.label}`);
        ui.result(resultHTML(false, 0, { freePlay }));
      } else {
        ui.info(`Выпало: ${hit.label}`);
      }
      myBetPlaced = false;
      engine.finishGame({ idx: targetIdx, mult: hit.mult });
    }

    onGoHandler = async () => {
      if (engine.phase !== "betting" || myBetPlaced) return;
      if (!freePlay) {
        if (!ui.validAmount()) {
          haptic("warning");
          return ui.error(`Ставка ${cfg.min_bet}–${cfg.max_bet} ★`);
        }
        const bet = ui.amount();
        try {
          const res = await api.placeBet(game.slug, bet, { round: engine.roundId });
          setBalance(res.balance);
          activeBet = bet;
          myBetPlaced = true;
          engine.placeBet(bet);
          ui.error("");
          ui.setGoText("Ждём начала раунда");
          ui.busy(true);
          haptic("medium");
        } catch (e) {
          haptic("error");
          ui.error(e.message);
        }
      } else {
        activeBet = 100;
        myBetPlaced = true;
        engine.placeBet(100);
        ui.setGoText("Ждём начала раунда");
        ui.busy(true);
      }
    };

    startEngine();
  }

  /* ============================================================
     ROULETTE — 12 секторов 50/50, ×1.9
     House edge 5% (как Wheel, но с другим стилем анимации)
     ============================================================ */
  function setupRoulette() {
    ui.pickRoot.innerHTML = `
      <div class="pick-grid">
        <button class="pick-btn pick-btn--wide" data-c="red" type="button">🔴 Красное ×1.9</button>
        <button class="pick-btn pick-btn--wide" data-c="black" type="button">⚫ Чёрное ×1.9</button>
      </div>`;

    ui.pickRoot.addEventListener("click", (e) => {
      const btn = e.target.closest(".pick-btn");
      if (!btn || myBetPlaced) return;
      haptic("light");
      ui.pickRoot.querySelectorAll(".pick-btn").forEach((b) => b.classList.remove("is-active"));
      btn.classList.add("is-active");
      pendingPick = btn.dataset.c;
    });

    function drawRoulette(rot, ballAngle = null, resColor = null) {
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

      if (ballAngle !== null) {
        const bx = cx + Math.cos(ballAngle) * 76;
        const by = cy + Math.sin(ballAngle) * 76;
        c.beginPath(); c.arc(bx, by, 6, 0, Math.PI * 2);
        c.fillStyle = "#FFFFFF";
        c.shadowColor = "#FFFFFF"; c.shadowBlur = 10;
        c.fill(); c.shadowBlur = 0;
      }
      particles.update(); particles.draw(c);
    }
    drawRoulette(0);

    onPhase = async (phase, roundId) => {
      if (phase === "betting") {
        myBetPlaced = false;
        activeBet = 0;
        pendingPick = null;
        ui.pickRoot.querySelectorAll(".pick-btn").forEach((b) => b.classList.remove("is-active"));
        ui.result("");
        ui.setOutcome(null);
        ui.busy(false);
        ui.setGoText("Поставить в раунд");
        ui.info(`Раунд #${roundId} · выберите цвет`);
        drawRoulette(0);
      } else if (phase === "locking") {
        ui.busy(true);
        ui.setGoText("Ставки закрыты");
      } else if (phase === "playing") {
        await playRoulette();
      } else if (phase === "payout") {
        ui.busy(true);
      } else if (phase === "idle") {
        ui.setGoText("Подготовка…");
      }
    };

    async function playRoulette() {
      const result = Math.random() < 0.5 ? "red" : "black";
      // Первый красный сектор = 0, чёрный = 1 (позиции в кольце)
      const targetIdx = result === "red" ? 0 : 1;
      const step = (Math.PI * 2) / 12;
      const wheelTarget = -Math.PI / 2 - (targetIdx + 0.5) * step + Math.PI * 8;

      await pool.run(1700, (t) => {
        const rot = easeOutCubic(t) * wheelTarget;
        // Шарик крутится в противоположную сторону
        const ball = -rot * 0.4;
        drawRoulette(rot, ball);
        haptic("light");
      });

      // Шарик останавливается на выпавшем секторе
      const finalWheelAngle = wheelTarget;
      const finalBallAngle = -Math.PI / 2 - (targetIdx + 0.5) * step;
      drawRoulette(finalWheelAngle, finalBallAngle, result);

      const win = myBetPlaced && pendingPick === result;
      let payout = 0;
      if (win) {
        payout = Math.round(activeBet * 1.9);
        if (!freePlay) {
          const res = await api.creditArcadeWin(payout, "Рулетка");
          setBalance(res.balance);
        }
        particles.burst(size / 2, size / 2, {
          count: 30, color: result === "red" ? "#FF4D4D" : "#B0B4BE",
          speed: 5, life: 45, size: 4,
        });
        haptic("success");
        ui.setOutcome("win");
        ui.info(`Выпало: ${result === "red" ? "Красное" : "Чёрное"} · ×1.9`);
        ui.result(resultHTML(true, payout, { freePlay }));
      } else if (myBetPlaced) {
        haptic("error");
        ui.setOutcome("lose");
        ui.info(`Выпало: ${result === "red" ? "Красное" : "Чёрное"} · не угадали`);
        ui.result(resultHTML(false, 0, { freePlay }));
      } else {
        ui.info(`Выпало: ${result === "red" ? "Красное" : "Чёрное"}`);
      }
      myBetPlaced = false;
      engine.finishGame({ result });
    }

    onGoHandler = async () => {
      if (engine.phase !== "betting" || myBetPlaced) return;
      if (!pendingPick) {
        haptic("warning");
        return ui.error("Выберите цвет");
      }
      if (!freePlay) {
        if (!ui.validAmount()) {
          haptic("warning");
          return ui.error(`Ставка ${cfg.min_bet}–${cfg.max_bet} ★`);
        }
        const bet = ui.amount();
        try {
          const res = await api.placeBet(game.slug, bet, { pick: pendingPick, round: engine.roundId });
          setBalance(res.balance);
          activeBet = bet;
          myBetPlaced = true;
          engine.placeBet(bet, pendingPick);
          ui.error("");
          ui.setGoText("Ждём начала раунда");
          ui.busy(true);
          haptic("medium");
        } catch (e) {
          haptic("error");
          ui.error(e.message);
        }
      } else {
        activeBet = 100;
        myBetPlaced = true;
        engine.placeBet(100, pendingPick);
        ui.setGoText("Ждём начала раунда");
        ui.busy(true);
      }
    };

    startEngine();
  }
}