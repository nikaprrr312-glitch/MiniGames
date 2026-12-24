// Простые дополнительные игры: Video Poker, Keno, Baccarat
import {
  shellHTML, bindShell, setupCanvas, palette, roundRectPath,
  tweenPool, resultHTML, gameConfig, haptic, fmt,
} from "./shared.js";
import { ParticleSystem } from "./effects.js";

const SUITS = ["♠", "♥", "♦", "♣"];
const VALUES = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
const VALUE_LABEL = { 11: "J", 12: "Q", 13: "K", 14: "A" };
const SUIT_RED = new Set(["♥", "♦"]);

function makeDeck() {
  const d = [];
  for (const s of SUITS) for (const v of VALUES) d.push({ s, v });
  return d;
}
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function mount({ root, game, balance, api, setBalance, onBack, freePlay = false }) {
  const cfg = gameConfig(game);
  root.innerHTML = shellHTML(game.title || "Игра", cfg, balance, { freePlay });
  const ui = bindShell(root, cfg, { onBack, freePlay });
  const pool = tweenPool();
  const { ctx: c, size } = setupCanvas(ui.canvas, 220);
  const particles = new ParticleSystem();
  let destroyed = false, activeBet = 0, busy = false;

  const handlers = { poker: setupPoker, keno: setupKeno, baccarat: setupBaccarat };
  const cleanup = (handlers[game.slug] || setupPoker)();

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

  function drawCard(x, y, card, { faceDown = false, selected = false } = {}) {
    const colors = palette();
    const w = 36, h = 52;
    roundRectPath(c, x, y, w, h, 6);
    c.fillStyle = faceDown ? "#1A1D26" : "#F5F7FB";
    c.fill();
    c.lineWidth = selected ? 2.5 : 1.5;
    c.strokeStyle = selected ? colors.accent : colors.border;
    if (selected) { c.shadowColor = colors.accent; c.shadowBlur = 10; }
    c.stroke();
    c.shadowBlur = 0;
    if (!faceDown) {
      c.fillStyle = SUIT_RED.has(card.s) ? "#D32F2F" : "#0D0E12";
      c.font = "800 12px 'JetBrains Mono', monospace";
      c.textAlign = "center"; c.textBaseline = "middle";
      c.fillText(String(VALUE_LABEL[card.v] || card.v), x + w / 2, y + 14);
      c.font = "16px system-ui";
      c.fillText(card.s, x + w / 2, y + 32);
    }
  }

  /* ============ VIDEO POKER ============ */
  function setupPoker() {
    let hand = [];
    let held = [false, false, false, false, false];
    let phase = "deal"; // deal | draw | done

    ui.setGoText(freePlay ? "Раздать" : "Ставка и раздача");
    ui.info("Оставьте нужные карты, обменяйте остальные");

    function evaluate(h) {
      // Возвращает { mult, label }
      const values = h.map((x) => x.v).sort((a, b) => a - b);
      const suits = h.map((x) => x.s);
      const counts = {};
      for (const v of values) counts[v] = (counts[v] || 0) + 1;
      const cs = Object.values(counts).sort((a, b) => b - a);
      const isFlush = new Set(suits).size === 1;
      const isStraight = values.every((v, i) => i === 0 || v === values[i - 1] + 1);

      if (isFlush && isStraight && values[0] === 10) return { mult: 250, label: "ROYAL FLUSH" };
      if (isFlush && isStraight) return { mult: 50, label: "STRAIGHT FLUSH" };
      if (cs[0] === 4) return { mult: 25, label: "FOUR OF A KIND" };
      if (cs[0] === 3 && cs[1] === 2) return { mult: 9, label: "FULL HOUSE" };
      if (isFlush) return { mult: 6, label: "FLUSH" };
      if (isStraight) return { mult: 4, label: "STRAIGHT" };
      if (cs[0] === 3) return { mult: 3, label: "THREE OF A KIND" };
      if (cs[0] === 2 && cs[1] === 2) return { mult: 2, label: "TWO PAIR" };
      // Пара валетов+
      for (const [v, n] of Object.entries(counts)) {
        if (n === 2 && Number(v) >= 11) return { mult: 1, label: "JACKS OR BETTER" };
      }
      return { mult: 0, label: "—" };
    }

    function drawPoker() {
      const colors = palette();
      c.clearRect(0, 0, size, size);
      c.fillStyle = colors.secondary;
      c.font = "700 11px system-ui";
      c.textAlign = "center"; c.textBaseline = "top";
      c.fillText("Нажмите на карту, чтобы оставить её", size / 2, 6);

      const startX = (size - 5 * 42 + 6) / 2;
      hand.forEach((card, i) => {
        drawCard(startX + i * 42, 90, card, { selected: held[i] });
        if (held[i]) {
          c.fillStyle = colors.accent;
          c.font = "700 10px system-ui";
          c.textAlign = "center";
          c.fillText("HOLD", startX + i * 42 + 18, 80);
        }
      });

      particles.update();
      particles.draw(c);
    }
    drawPoker();

    ui.canvas.addEventListener("click", (e) => {
      if (phase !== "deal" || busy) return;
      const rect = ui.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      if (y < 90 || y > 142) return;
      const startX = (size - 5 * 42 + 6) / 2;
      const idx = Math.floor((x - startX) / 42);
      if (idx < 0 || idx >= 5) return;
      haptic("light");
      held[idx] = !held[idx];
      drawPoker();
    });

    ui.onGo(async () => {
      if (busy) return;
      ui.error("");
      if (phase === "deal") {
        let bet = 0;
        try { bet = await chargeBet(); if (bet === null) return; }
        catch (e) { haptic("error"); return ui.error(e.message); }
        activeBet = bet;
        hand = shuffle(makeDeck()).slice(0, 5);
        held = [false, false, false, false, false];
        phase = "deal";
        drawPoker();
        ui.setGoText("Обменять");
        ui.info("Отметьте карты, которые оставить, затем «Обменять»");
        return;
      }

      if (phase === "deal") {
        // Обмен
        busy = true; ui.busy(true);
        haptic("medium");
        const fresh = shuffle(makeDeck());
        let k = 0;
        for (let i = 0; i < 5; i++) if (!held[i]) hand[i] = fresh[k++];
        drawPoker();
        const res = evaluate(hand);
        if (res.mult > 0) {
          particles.burst(size / 2, size / 2, {
            count: 30, color: "#00E676", speed: 5, life: 45, size: 4,
          });
        }
        const payout = res.mult > 0 ? await creditWin(activeBet, res.mult, `Покер · ${res.label}`) : 0;
        haptic(res.mult > 0 ? "success" : "error");
        ui.setOutcome(res.mult > 0 ? "win" : "lose");
        ui.info(`${res.label}${res.mult > 0 ? ` · ×${res.mult}` : " · без выигрыша"}`);
        ui.result(resultHTML(res.mult > 0, payout, { freePlay }));
        phase = "done";
        root.querySelector(".game__retry")?.addEventListener("click", () => {
          ui.result(""); ui.setOutcome(null); particles.clear();
          phase = "deal"; hand = []; held = [false, false, false, false, false];
          ui.busy(false);
          ui.setGoText(freePlay ? "Раздать" : "Ставка и раздача");
          ui.info("Оставьте нужные карты, обменяйте остальные");
          drawPoker();
        });
        busy = false; ui.busy(false);
      }
    });
  }

  /* ============ KENO ============ */
  function setupKeno() {
    let picked = new Set();
    let drawn = new Set();
    const MAX_PICK = 5;

    ui.setGoText(freePlay ? "Играть" : "Ставка и игра");
    ui.info(`Выберите до ${MAX_PICK} чисел (1–80)`);

    function drawKeno() {
      const colors = palette();
      c.clearRect(0, 0, size, size);
      const cols = 10, rows = 8;
      const cw = size / cols, ch = size / rows;
      for (let i = 0; i < 80; i++) {
        const x = (i % cols) * cw + 2;
        const y = Math.floor(i / cols) * ch + 2;
        const n = i + 1;
        const isPicked = picked.has(n);
        const isDrawn = drawn.has(n);
        const isHit = isPicked && isDrawn;
        roundRectPath(c, x, y, cw - 4, ch - 4, 4);
        c.fillStyle = isHit ? "rgba(0,230,118,0.35)" :
          isPicked ? "rgba(42,171,238,0.25)" :
          isDrawn ? "rgba(255,77,77,0.25)" : colors.elevated;
        c.fill();
        c.strokeStyle = isHit ? colors.accent : isPicked ? colors.blue : isDrawn ? colors.red : colors.border;
        c.lineWidth = 1.5;
        c.stroke();
        c.fillStyle = colors.text;
        c.font = "700 10px 'JetBrains Mono', monospace";
        c.textAlign = "center"; c.textBaseline = "middle";
        c.fillText(String(n), x + (cw - 4) / 2, y + (ch - 4) / 2);
      }
      particles.update(); particles.draw(c);
    }
    drawKeno();

    function payoutFor(hits) {
      // Простая таблица
      const table = { 0: 0, 1: 0, 2: 1, 3: 3, 4: 10, 5: 100 };
      return table[hits] ?? 0;
    }

    ui.canvas.addEventListener("click", (e) => {
      if (busy || drawn.size > 0) return;
      const rect = ui.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const cols = 10, rows = 8;
      const cw = size / cols, ch = size / rows;
      const col = Math.floor(x / cw);
      const row = Math.floor(y / ch);
      if (col < 0 || col >= cols || row < 0 || row >= rows) return;
      const n = row * cols + col + 1;
      haptic("light");
      if (picked.has(n)) picked.delete(n);
      else if (picked.size < MAX_PICK) picked.add(n);
      else haptic("warning");
      drawKeno();
    });

    ui.onGo(async () => {
      if (busy) return;
      if (picked.size === 0) { haptic("warning"); return ui.error("Выберите хотя бы одно число"); }
      ui.error("");
      let bet = 0;
      try { bet = await chargeBet(); if (bet === null) return; }
      catch (e) { haptic("error"); return ui.error(e.message); }
      busy = true; ui.busy(true);
      haptic("medium");
      // Розыгрыш 20 чисел
      const nums = Array.from({ length: 80 }, (_, i) => i + 1);
      shuffle(nums);
      drawn = new Set(nums.slice(0, 20));
      // Анимация появления
      await pool.run(800, (t) => {
        drawKeno();
        // подсвечиваем постепенно
      });
      drawKeno();
      const hits = [...picked].filter((n) => drawn.has(n)).length;
      const mult = payoutFor(hits);
      const payout = mult > 0 ? await creditWin(bet, mult, `Кено · ${hits} из ${picked.size}`) : 0;
      if (mult > 0) {
        particles.burst(size / 2, size / 2, {
          count: 36, color: "#00E676", speed: 5, life: 45, size: 4,
        });
      }
      haptic(mult > 0 ? "success" : "error");
      ui.setOutcome(mult > 0 ? "win" : "lose");
      ui.info(`Угадано ${hits} из ${picked.size}${mult > 0 ? ` · ×${mult}` : ""}`);
      ui.result(resultHTML(mult > 0, payout, { freePlay }));
      root.querySelector(".game__retry")?.addEventListener("click", () => {
        ui.result(""); ui.setOutcome(null); particles.clear();
        picked.clear(); drawn.clear();
        ui.busy(false);
        ui.setGoText(freePlay ? "Играть" : "Ставка и игра");
        ui.info(`Выберите до ${MAX_PICK} чисел (1–80)`);
        drawKeno();
      });
      busy = false; ui.busy(false);
    });
  }

  /* ============ BACCARAT ============ */
  function setupBaccarat() {
    let pick = null;
    let playerHand = [], bankerHand = [];

    ui.pickRoot.innerHTML = `
      <div class="pick-grid" style="grid-template-columns: repeat(3, 1fr);">
        <button class="pick-btn" data-b="player" type="button">👤 Игрок</button>
        <button class="pick-btn" data-b="banker" type="button">🏦 Банкир</button>
        <button class="pick-btn" data-b="tie" type="button">🤝 Ничья</button>
      </div>`;
    ui.setGoText(freePlay ? "Раздать" : "Ставка и раздача");
    ui.info("Игрок / Банкир ×1.9 · Ничья ×8");

    ui.pickRoot.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-b]");
      if (!btn || busy) return;
      haptic("light");
      ui.pickRoot.querySelectorAll(".pick-btn").forEach((b) => b.classList.remove("is-active"));
      btn.classList.add("is-active");
      pick = btn.dataset.b;
    });

    function cardValue(c) {
      if (c.v >= 10) return 0;
      return c.v;
    }
    function handTotal(hand) {
      return hand.reduce((s, c) => s + cardValue(c), 0) % 10;
    }

    function drawBaccarat(reveal = false) {
      const colors = palette();
      c.clearRect(0, 0, size, size);
      c.fillStyle = colors.secondary;
      c.font = "700 11px system-ui";
      c.textAlign = "left"; c.textBaseline = "top";
      c.fillText(`ИГРОК: ${reveal ? handTotal(playerHand) : "?"}`, 12, 10);
      c.fillText(`БАНКИР: ${reveal ? handTotal(bankerHand) : "?"}`, 12, 30);

      playerHand.forEach((card, i) => drawCard(12 + i * 42, 46, card, { faceDown: !reveal && i > 0 }));
      bankerHand.forEach((card, i) => drawCard(12 + i * 42, 130, card, { faceDown: !reveal }));
      particles.update(); particles.draw(c);
    }
    drawBaccarat();

    async function dealCard(who) {
      const c1 = shuffle(makeDeck())[0];
      if (who === "player") playerHand.push(c1);
      else bankerHand.push(c1);
      haptic("light");
    }

    ui.onGo(async () => {
      if (busy) return;
      if (!pick) { haptic("warning"); return ui.error("Выберите Игрок / Банкир / Ничья"); }
      ui.error("");
      let bet = 0;
      try { bet = await chargeBet(); if (bet === null) return; }
      catch (e) { haptic("error"); return ui.error(e.message); }
      busy = true; ui.busy(true);
      haptic("medium");

      const deck = shuffle(makeDeck());
      playerHand = [deck[0], deck[2]];
      bankerHand = [deck[1], deck[3]];

      // Стандартные правила добора
      let pt = handTotal(playerHand);
      let bt = handTotal(bankerHand);
      let nextCard = 4;
      // Игрок
      if (pt <= 5) { playerHand.push(deck[nextCard++]); pt = handTotal(playerHand); }
      // Банкир (упрощённо: добирает, если < 6)
      if (bt <= 5) { bankerHand.push(deck[nextCard++]); bt = handTotal(bankerHand); }

      await pool.run(400, (t) => drawBaccarat(t > 0.5));
      drawBaccarat(true);

      const result = pt > bt ? "player" : bt > pt ? "banker" : "tie";
      const win = pick === result;
      const mult = result === "tie" ? 8 : 1.9;
      const payout = win ? await creditWin(bet, mult, `Баккара · ${result}`) : 0;
      if (win) {
        particles.burst(size / 2, size / 2, {
          count: 32, color: "#00E676", speed: 5, life: 45, size: 4,
        });
      }
      haptic(win ? "success" : "error");
      ui.setOutcome(win ? "win" : "lose");
      ui.info(`Игрок ${pt} : Банкир ${bt}`);
      ui.result(resultHTML(win, payout, { freePlay }));
      root.querySelector(".game__retry")?.addEventListener("click", () => {
        ui.result(""); ui.setOutcome(null); particles.clear();
        playerHand = []; bankerHand = []; pick = null;
        ui.pickRoot.querySelectorAll(".pick-btn").forEach((b) => b.classList.remove("is-active"));
        drawBaccarat();
      });
      busy = false; ui.busy(false);
    });
  }

  return {
    destroy() {
      destroyed = true;
      pool.cancelAll();
      particles.clear();
      cleanup?.();
    },
  };
}