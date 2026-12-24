// 4 простые игры: Чёт/Нечет, Сумма костей, 3 монетки, Лото 6/45
// Все solo → всегда freePlay (тренировка)
import {
  shellHTML, bindShell, setupCanvas, palette, roundRectPath,
  tweenPool, easeOutCubic, resultHTML, gameConfig, haptic, fmt,
} from "./shared.js";
import { ParticleSystem, makeShaker } from "./effects.js";

export function mount({ root, game, balance, api, setBalance, onBack, freePlay = false }) {
  const cfg = gameConfig(game);
  root.innerHTML = shellHTML(game.title, cfg, balance, { freePlay });
  const ui = bindShell(root, cfg, { onBack, freePlay });
  const pool = tweenPool();
  const { ctx: c, size } = setupCanvas(ui.canvas, 220);
  const particles = new ParticleSystem();
  const shaker = makeShaker();
  let destroyed = false, busy = false;

  function attachRetry(draw) {
    root.querySelector(".game__retry")?.addEventListener("click", () => {
      ui.result(""); ui.setOutcome(null); particles.clear(); shaker.reset(); busy = false; draw();
    });
  }

  const handlers = {
    evenodd: setupEvenOdd,
    sumdice: setupSumDice,
    threecoins: setupThreeCoins,
    lotto: setupLotto,
  };
  const cleanup = (handlers[game.slug] || setupEvenOdd)();

  return {
    destroy() {
      destroyed = true;
      pool.cancelAll();
      particles.clear();
      cleanup?.();
    },
  };

  /* ============ 1. ЧЁТ / НЕЧЕТ ============ */
  function setupEvenOdd() {
    let pick = null;
    ui.pickRoot.innerHTML = `
      <div class="pick-grid">
        <button class="pick-btn pick-btn--wide" data-p="even" type="button">Чёт ×1.9</button>
        <button class="pick-btn pick-btn--wide" data-p="odd" type="button">Нечет ×1.9</button>
      </div>`;
    ui.setGoText("Угадать");
    ui.info("Загадано число 1–100. Чёт или нечет? (×1.9)");

    ui.pickRoot.addEventListener("click", (e) => {
      const btn = e.target.closest(".pick-btn");
      if (!btn || busy) return;
      haptic("light");
      ui.pickRoot.querySelectorAll(".pick-btn").forEach((b) => b.classList.remove("is-active"));
      btn.classList.add("is-active");
      pick = btn.dataset.p;
    });

    function drawEvenOdd(num = null, glow = null) {
      const colors = palette();
      c.clearRect(0, 0, size, size);
      c.fillStyle = colors.text;
      c.font = "800 84px 'JetBrains Mono', monospace";
      c.textAlign = "center"; c.textBaseline = "middle";
      if (glow) { c.shadowColor = glow; c.shadowBlur = 24; }
      c.fillText(num !== null ? String(num) : "?", size / 2, size / 2);
      c.shadowBlur = 0;
      c.fillStyle = colors.secondary;
      c.font = "700 13px system-ui";
      c.fillText(num !== null ? (num % 2 === 0 ? "ЧЁТ" : "НЕЧЕТ") : "Чёт / Нечет", size / 2, size - 20);
      particles.update(); particles.draw(c);
    }
    drawEvenOdd();

    ui.onGo(async () => {
      if (busy) return;
      if (!pick) { haptic("warning"); return ui.error("Выберите Чёт или Нечет"); }
      ui.error("");
      busy = true; ui.busy(true); ui.result(""); ui.setOutcome(null);
      haptic("medium");
      // Анимация
      let lastNum = 0;
      await pool.run(700, (t) => {
        const n = 1 + Math.floor(t * 30) % 100;
        if (n !== lastNum) { lastNum = n; drawEvenOdd(n); }
      });
      const num = 1 + Math.floor(Math.random() * 100);
      const isEven = num % 2 === 0;
      const win = (pick === "even" && isEven) || (pick === "odd" && !isEven);
      const colors = palette();
      drawEvenOdd(num, win ? colors.accent : colors.red);
      if (win) particles.burst(size / 2, size / 2, { count: 28, color: "#00E676", speed: 5, life: 45, size: 4 });
      else shaker.shake(8);
      haptic(win ? "success" : "error");
      ui.setOutcome(win ? "win" : "lose");
      ui.info(`Выпало ${num} · ${isEven ? "чёт" : "нечет"}`);
      ui.result(resultHTML(win, win ? 100 : 0, { freePlay: true }));
      attachRetry(() => drawEvenOdd());
    });
  }

  /* ============ 2. СУММА КОСТЕЙ ============ */
  function setupSumDice() {
    let pick = null;
    ui.pickRoot.innerHTML = `
      <div class="pick-grid" style="grid-template-columns: repeat(6, 1fr);">
        ${[2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => `<button class="pick-btn" data-s="${n}" type="button">${n}</button>`).join("")}
      </div>`;
    ui.setGoText("Бросить");
    ui.info("2 кубика. Угадайте сумму (множитель зависит от суммы)");

    ui.pickRoot.addEventListener("click", (e) => {
      const btn = e.target.closest(".pick-btn");
      if (!btn || busy) return;
      haptic("light");
      ui.pickRoot.querySelectorAll(".pick-btn").forEach((b) => b.classList.remove("is-active"));
      btn.classList.add("is-active");
      pick = Number(btn.dataset.s);
    });

    function multFor(sum) {
      const dist = { 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 7: 6, 8: 5, 9: 4, 10: 3, 11: 2, 12: 1 };
      return Math.round((36 / dist[sum]) * 0.95 * 100) / 100;
    }

    function drawDice(d1 = null, d2 = null, glow = null) {
      const colors = palette();
      c.clearRect(0, 0, size, size);
      const cw = 70, gap = 24;
      const x1 = size / 2 - cw - gap / 2, x2 = size / 2 + gap / 2;
      const y = size / 2 - cw / 2;
      const drawDie = (x, v, g) => {
        roundRectPath(c, x, y, cw, cw, 12);
        c.fillStyle = colors.elevated; c.fill();
        c.lineWidth = 2;
        c.strokeStyle = g || colors.border;
        if (g) { c.shadowColor = g; c.shadowBlur = 14; }
        c.stroke(); c.shadowBlur = 0;
        c.fillStyle = g || colors.text;
        c.font = "800 36px 'JetBrains Mono', monospace";
        c.textAlign = "center"; c.textBaseline = "middle";
        c.fillText(v !== null ? String(v) : "?", x + cw / 2, y + cw / 2);
      };
      drawDie(x1, d1, glow); drawDie(x2, d2, glow);
      c.fillStyle = colors.secondary;
      c.font = "700 14px 'JetBrains Mono', monospace";
      c.fillText(`Сумма: ${d1 !== null && d2 !== null ? d1 + d2 : "?"}`, size / 2, size - 22);
      particles.update(); particles.draw(c);
    }
    drawDice();

    ui.onGo(async () => {
      if (busy) return;
      if (!pick) { haptic("warning"); return ui.error("Выберите сумму"); }
      ui.error("");
      busy = true; ui.busy(true); ui.result(""); ui.setOutcome(null);
      haptic("medium");
      await pool.run(500, (t) => {
        const d1 = 1 + Math.floor(t * 20) % 6;
        const d2 = 1 + Math.floor(t * 15) % 6;
        drawDice(d1, d2);
      });
      const d1 = 1 + Math.floor(Math.random() * 6);
      const d2 = 1 + Math.floor(Math.random() * 6);
      const sum = d1 + d2;
      const win = sum === pick;
      const colors = palette();
      drawDice(d1, d2, win ? colors.accent : colors.red);
      if (win) particles.burst(size / 2, size / 2, { count: 28, color: "#00E676", speed: 5, life: 45, size: 4 });
      else shaker.shake(8);
      haptic(win ? "success" : "error");
      ui.setOutcome(win ? "win" : "lose");
      const mult = multFor(pick);
      ui.info(`${d1} + ${d2} = ${sum}${win ? ` · ×${mult}` : ""}`);
      ui.result(resultHTML(win, win ? Math.round(100 * mult) : 0, { freePlay: true }));
      attachRetry(() => drawDice());
    });
  }

  /* ============ 3. ТРИ МОНЕТКИ ============ */
  function setupThreeCoins() {
    const COMBOS = ["HHH", "HHT", "HTH", "THH", "HTT", "THT", "TTH", "TTT"];
    const LABEL = { H: "🦅", T: "🪙" };
    let pick = null;
    ui.pickRoot.innerHTML = `
      <div class="pick-grid" style="grid-template-columns: repeat(4, 1fr);">
        ${COMBOS.map((cb) => `<button class="pick-btn" data-cb="${cb}" type="button" style="font-size:11px;">${cb.split("").map((x) => LABEL[x]).join("")}</button>`).join("")}
      </div>`;
    ui.setGoText("Подбросить");
    ui.info("3 монетки. Угадайте комбинацию (×7)");

    ui.pickRoot.addEventListener("click", (e) => {
      const btn = e.target.closest(".pick-btn");
      if (!btn || busy) return;
      haptic("light");
      ui.pickRoot.querySelectorAll(".pick-btn").forEach((b) => b.classList.remove("is-active"));
      btn.classList.add("is-active");
      pick = btn.dataset.cb;
    });

    function drawCoins(result = null, glow = null) {
      const colors = palette();
      c.clearRect(0, 0, size, size);
      const r = 42, gap = 14;
      const total = r * 2 * 3 + gap * 2;
      const startX = (size - total) / 2 + r;
      const cy = size / 2;
      for (let i = 0; i < 3; i++) {
        const cx = startX + i * (r * 2 + gap);
        c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2);
        c.fillStyle = colors.elevated; c.fill();
        c.lineWidth = 2;
        c.strokeStyle = glow || colors.border;
        if (glow) { c.shadowColor = glow; c.shadowBlur = 14; }
        c.stroke(); c.shadowBlur = 0;
        c.font = "44px system-ui";
        c.textAlign = "center"; c.textBaseline = "middle";
        c.fillText(result ? LABEL[result[i]] : "❔", cx, cy + 2);
      }
      c.fillStyle = colors.secondary;
      c.font = "700 12px system-ui";
      c.fillText(result || "— — —", size / 2, size - 18);
      particles.update(); particles.draw(c);
    }
    drawCoins();

    ui.onGo(async () => {
      if (busy) return;
      if (!pick) { haptic("warning"); return ui.error("Выберите комбинацию"); }
      ui.error("");
      busy = true; ui.busy(true); ui.result(""); ui.setOutcome(null);
      haptic("medium");
      await pool.run(600, (t) => {
        const cb = COMBOS[Math.floor(t * 20) % COMBOS.length];
        drawCoins(cb);
      });
      const final = COMBOS[Math.floor(Math.random() * COMBOS.length)];
      const win = pick === final;
      const colors = palette();
      drawCoins(final, win ? colors.accent : colors.red);
      if (win) particles.burst(size / 2, size / 2, { count: 30, color: "#00E676", speed: 5, life: 45, size: 4 });
      else shaker.shake(8);
      haptic(win ? "success" : "error");
      ui.setOutcome(win ? "win" : "lose");
      ui.info(win ? `Совпало ${final}! ×7` : `Выпало ${final}`);
      ui.result(resultHTML(win, win ? 700 : 0, { freePlay: true }));
      attachRetry(() => drawCoins());
    });
  }

  /* ============ 4. ЛОТО 6 / 45 ============ */
  function setupLotto() {
    const picked = new Set();
    let drawn = new Set();
    const PICK_COUNT = 6;

    ui.setGoText("Играть");
    ui.info(`Выберите 6 чисел (1–45). Множители: 3 совпадения ×2, 4 → ×10, 5 → ×100, 6 → ×1000`);

    function drawLotto() {
      const colors = palette();
      c.clearRect(0, 0, size, size);
      const cols = 9, rows = 5;
      const cellW = size / cols, cellH = size / rows;
      for (let i = 0; i < 45; i++) {
        const x = (i % cols) * cellW + 2;
        const y = Math.floor(i / cols) * cellH + 2;
        const n = i + 1;
        const isPicked = picked.has(n);
        const isDrawn = drawn.has(n);
        const isHit = isPicked && isDrawn;
        roundRectPath(c, x, y, cellW - 4, cellH - 4, 5);
        c.fillStyle = isHit ? "rgba(0,230,118,0.4)" :
          isPicked ? "rgba(42,171,238,0.3)" :
          isDrawn ? "rgba(255,77,77,0.25)" : colors.elevated;
        c.fill();
        c.strokeStyle = isHit ? colors.accent : isPicked ? colors.blue : isDrawn ? colors.red : colors.border;
        c.lineWidth = 1.5;
        c.stroke();
        c.fillStyle = colors.text;
        c.font = "700 11px 'JetBrains Mono', monospace";
        c.textAlign = "center"; c.textBaseline = "middle";
        c.fillText(String(n), x + (cellW - 4) / 2, y + (cellH - 4) / 2);
      }
      particles.update(); particles.draw(c);
    }
    drawLotto();

    ui.canvas.addEventListener("click", (e) => {
      if (busy || drawn.size > 0) return;
      const rect = ui.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left, y = e.clientY - rect.top;
      const cols = 9, rows = 5;
      const cellW = size / cols, cellH = size / rows;
      const col = Math.floor(x / cellW), row = Math.floor(y / cellH);
      if (col < 0 || col >= cols || row < 0 || row >= rows) return;
      const n = row * cols + col + 1;
      haptic("light");
      if (picked.has(n)) picked.delete(n);
      else if (picked.size < PICK_COUNT) picked.add(n);
      else haptic("warning");
      drawLotto();
    });

    ui.onGo(async () => {
      if (busy) return;
      if (picked.size !== PICK_COUNT) { haptic("warning"); return ui.error("Выберите ровно 6 чисел"); }
      ui.error("");
      busy = true; ui.busy(true); ui.result(""); ui.setOutcome(null);
      haptic("medium");
      // Розыгрыш 6 из 45
      const nums = Array.from({ length: 45 }, (_, i) => i + 1);
      for (let i = nums.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [nums[i], nums[j]] = [nums[j], nums[i]];
      }
      drawn = new Set(nums.slice(0, 6));
      // Анимация
      const drawnArr = [...drawn];
      const drawnShown = new Set();
      await pool.run(1200, (t) => {
        const idx = Math.floor(t * 6);
        for (let i = 0; i < idx && i < drawnArr.length; i++) drawnShown.add(drawnArr[i]);
        const saved = drawn; drawn = drawnShown; drawLotto(); drawn = saved;
      });
      drawLotto();
      const hits = [...picked].filter((n) => drawn.has(n)).length;
      const mult = { 0: 0, 1: 0, 2: 0, 3: 2, 4: 10, 5: 100, 6: 1000 }[hits] || 0;
      const win = mult > 0;
      if (win) particles.burst(size / 2, size / 2, { count: 36, color: "#00E676", speed: 5, life: 45, size: 4 });
      haptic(win ? "success" : "error");
      ui.setOutcome(win ? "win" : "lose");
      ui.info(`Совпадений: ${hits} из 6${mult > 0 ? ` · ×${mult}` : ""}`);
      ui.result(resultHTML(win, win ? 100 * mult : 0, { freePlay: true }));
      attachRetry(() => { picked.clear(); drawn.clear(); drawLotto(); });
      busy = false; ui.busy(false);
    });
  }
}