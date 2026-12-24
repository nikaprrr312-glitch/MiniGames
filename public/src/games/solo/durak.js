// Подкидной Дурак 1 на 1 против ИИ
// 36 карт (6–туз). Козырь. Атака / защита / подкидывание.
// Экономика: соло — free; при запуске из режима "Дуо" ставка × 2 − комиссия 5% → победителю.
import {
  shellHTML, bindShell, setupCanvas, palette, roundRectPath,
  tweenPool, resultHTML, gameConfig, haptic, fmt,
} from "./shared.js";
import { ParticleSystem } from "./effects.js";

const SUITS = ["♠", "♥", "♦", "♣"];
const VALUES = [6, 7, 8, 9, 10, 11, 12, 13, 14];
const VALUE_LABEL = { 11: "J", 12: "Q", 13: "K", 14: "A" };
const SUIT_RED = new Set(["♥", "♦"]);

function makeDeck() {
  const d = [];
  for (const s of SUITS) for (const v of VALUES) d.push({ s, v });
  for (let i = d.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

function cardLabel(c) {
  return `${VALUE_LABEL[c.v] || c.v}${c.s}`;
}

function beats(def, atk, trump) {
  // def бьёт atk?
  if (def.s === atk.s) return def.v > atk.v;
  if (def.s === trump) return true;
  return false;
}

export function mount({ root, game, balance, api, setBalance, onBack, freePlay = false }) {
  const cfg = gameConfig(game);
  root.innerHTML = shellHTML("Дурак", cfg, balance, { freePlay });
  const ui = bindShell(root, cfg, { onBack, freePlay });
  const pool = tweenPool();
  const { ctx: c, size } = setupCanvas(ui.canvas, 220);
  const particles = new ParticleSystem();

  let destroyed = false;
  let state = "idle"; // idle | player_turn | bot_thinking | done
  let deck = [];
  let trump = "♠";
  let trumpCard = null;
  let playerHand = [];
  let botHand = [];
  let table = []; // [{atk, def}] — пары атакующая/защитная
  let discard = [];
  let turn = "player"; // кто атакует
  let activeBet = 0;
  let selectedCard = null; // индекс выбранной карты игрока

  ui.setGoText(freePlay ? "Начать партию" : "Ставка и начало");
  ui.info("Подкидной Дурак · 1 на 1 против ИИ");

  function trumpLabel() {
    const colors = palette();
    return `Козырь: ${trump}${trumpCard ? ` (${cardLabel(trumpCard)})` : ""}`;
  }

  /* ---------- Отрисовка ---------- */
  function drawCard(x, y, card, { faceDown = false, highlight = false, selected = false } = {}) {
    const colors = palette();
    const w = 36, h = 52;
    roundRectPath(c, x, y, w, h, 6);
    c.fillStyle = faceDown ? "#1A1D26" : "#F5F7FB";
    c.fill();
    c.lineWidth = selected ? 2.5 : 1.5;
    c.strokeStyle = selected ? colors.accent : (highlight ? colors.accent : colors.border);
    if (selected || highlight) { c.shadowColor = colors.accent; c.shadowBlur = 10; }
    c.stroke();
    c.shadowBlur = 0;

    if (!faceDown) {
      const isRed = SUIT_RED.has(card.s);
      c.fillStyle = isRed ? "#D32F2F" : "#0D0E12";
      c.font = "800 12px 'JetBrains Mono', monospace";
      c.textAlign = "center"; c.textBaseline = "middle";
      c.fillText(String(VALUE_LABEL[card.v] || card.v), x + w / 2, y + 14);
      c.font = "16px system-ui";
      c.fillText(card.s, x + w / 2, y + 32);
    } else {
      c.fillStyle = "#2A2D3A";
      c.font = "16px system-ui";
      c.textAlign = "center"; c.textBaseline = "middle";
      c.fillText("🂠", x + w / 2, y + h / 2);
    }
  }

  function drawTable() {
    const colors = palette();
    c.clearRect(0, 0, size, size);

    // Подписи
    c.fillStyle = colors.secondary;
    c.font = "700 11px system-ui";
    c.textAlign = "left"; c.textBaseline = "top";
    c.fillText(`БОТ: ${botHand.length} карт`, 8, 6);
    c.fillText(`ВЫ: ${playerHand.length} карт`, 8, size - 12);

    // Козырь
    c.textAlign = "right";
    c.fillStyle = colors.accent;
    c.fillText(trumpLabel(), size - 8, 6);

    // Колода
    if (deck.length > 0) {
      drawCard(size - 48, 22, { s: "♠", v: 6 }, { faceDown: true });
      c.fillStyle = colors.secondary;
      c.font = "700 10px 'JetBrains Mono', monospace";
      c.textAlign = "center"; c.textBaseline = "top";
      c.fillText(String(deck.length), size - 30, 76);
    }

    // Рука бота (рубашкой)
    botHand.forEach((card, i) => {
      drawCard(12 + i * 30, 22, card, { faceDown: true });
    });

    // Стол — пары
    const startX = 12;
    const startY = 88;
    table.forEach((pair, i) => {
      const x = startX + i * 42;
      drawCard(x, startY, pair.atk);
      if (pair.def) drawCard(x + 18, startY + 6, pair.def, { highlight: true });
    });

    // Рука игрока
    playerHand.forEach((card, i) => {
      const x = 12 + i * 30;
      const y = size - 62;
      drawCard(x, y, card, { selected: selectedCard === i });
    });

    particles.update();
    particles.draw(c);
  }
  drawTable();

  /* ---------- Игровая логика ---------- */
  function startGame() {
    deck = makeDeck();
    trump = deck[Math.floor(Math.random() * SUITS.length)].s;
    // Козырь — нижняя карта колоды
    const trumpIdx = deck.findIndex((c) => c.s === trump);
    if (trumpIdx >= 0) {
      trumpCard = deck.splice(trumpIdx, 1)[0];
      deck.push(trumpCard);
    }
    playerHand = deck.splice(0, 6);
    botHand = deck.splice(0, 6);
    table = [];
    discard = [];
    // Первый ход — у кого младший козырь
    const playerLow = Math.min(...playerHand.filter((c) => c.s === trump).map((c) => c.v), 99);
    const botLow = Math.min(...botHand.filter((c) => c.s === trump).map((c) => c.v), 99);
    turn = playerLow <= botLow ? "player" : "bot";
    state = "player_turn";
    ui.info(`Ваш ход. ${turn === "player" ? "Атакуйте!" : "Бот атакует первым."}`);
    drawTable();

    if (turn === "bot") botAttack();
  }

  function replenish(hand) {
    while (hand.length < 6 && deck.length > 0) {
      hand.push(deck.shift());
    }
  }

  function botAttack() {
    if (destroyed) return;
    state = "bot_thinking";
    ui.info("Бот атакует…");
    setTimeout(() => {
      if (destroyed || state === "done") return;
      // Выбор карты: младшая не козырная, если возможно
      const nonTrump = botHand.filter((c) => c.s !== trump);
      let card;
      if (nonTrump.length) {
        card = nonTrump.reduce((m, x) => (x.v < m.v ? x : m), nonTrump[0]);
      } else {
        card = botHand[0];
      }
      botHand.splice(botHand.indexOf(card), 1);
      table.push({ atk: card, def: null });
      drawTable();
      haptic("light");
      state = "player_turn";
      ui.info("Атака бота — защищайтесь или берите");
      updateButtons();
    }, 600);
  }

  function playerAttack(cardIdx) {
    const card = playerHand[cardIdx];
    playerHand.splice(cardIdx, 1);
    selectedCard = null;
    table.push({ atk: card, def: null });
    drawTable();
    haptic("light");
    state = "bot_thinking";
    ui.info("Бот защищается…");
    updateButtons();
    setTimeout(() => {
      if (destroyed || state === "done") return;
      const lastPair = table[table.length - 1];
      const atk = lastPair.atk;
      // Ищем подходящую для защиты
      const candidates = botHand.filter((c) => beats(c, atk, trump));
      if (candidates.length > 0) {
        // Бот защитился
        const def = candidates.reduce((m, x) => (x.v < m.v ? x : m), candidates[0]);
        botHand.splice(botHand.indexOf(def), 1);
        lastPair.def = def;
        drawTable();
        haptic("success");
        // Проверяем подкидывание
        setTimeout(() => tryPodkidanie(), 400);
      } else {
        // Бот берёт
        ui.info("Бот берёт карты…");
        botTakeAll();
      }
    }, 700);
  }

  function tryPodkidanie() {
    // Можем ли подкинуть игроку
    if (destroyed || state === "done") return;
    const tableValues = new Set(table.flatMap((p) => [p.atk.v, p.def?.v].filter(Boolean)));
    const canPod = playerHand.some((c) => tableValues.has(c.v));
    if (canPod) {
      ui.info("Можно подкинуть карту или завершить ход");
      ui.setGoText("Завершить ход");
      state = "player_turn";
    } else {
      endRound();
    }
    updateButtons();
  }

  function botTakeAll() {
    for (const pair of table) {
      botHand.push(pair.atk);
      if (pair.def) botHand.push(pair.def);
    }
    table = [];
    replenish(botHand);
    replenish(playerHand);
    drawTable();
    turn = "player";
    state = "player_turn";
    selectedCard = null;
    ui.info("Вы атакуете. Выберите карту.");
    updateButtons();
    checkEnd();
  }

  function endRound() {
    // Все отбиты — в отбой
    for (const pair of table) {
      discard.push(pair.atk);
      if (pair.def) discard.push(pair.def);
    }
    table = [];
    replenish(botHand);
    replenish(playerHand);
    drawTable();
    checkEnd();
    if (state === "done") return;
    turn = "player";
    state = "player_turn";
    selectedCard = null;
    ui.info("Ваша атака. Выберите карту.");
    updateButtons();
  }

  function checkEnd() {
    if (playerHand.length === 0 && table.length === 0) {
      finishGame(true);
    } else if (botHand.length === 0 && table.length === 0) {
      finishGame(false);
    }
  }

  async function finishGame(win) {
    state = "done";
    ui.busy(true);
    particles.burst(size / 2, size / 2, {
      count: win ? 40 : 20,
      color: win ? "#00E676" : "#FF4D4D",
      speed: 5, life: 45, size: 4,
    });

    let payout = 0;
    if (!freePlay && activeBet > 0) {
      // Дурак — PvP: банк = ставка × 2, комиссия 5%
      const bank = activeBet * 2;
      const commission = Math.round(bank * 0.05);
      if (win) {
        payout = bank - commission;
        const res = await api.creditArcadeWin(payout, "Дурак");
        setBalance(res.balance);
      } else {
        // Ставка уже списана, просто фиксируем проигрыш
        payout = 0;
      }
    }

    haptic(win ? "success" : "error");
    ui.setOutcome(win ? "win" : "lose");
    ui.info(win ? "Победа! Банк ваш" : "Бот победил");
    ui.result(resultHTML(win, payout, { freePlay }));
    root.querySelector(".game__retry")?.addEventListener("click", () => {
      ui.result("");
      ui.setOutcome(null);
      particles.clear();
      state = "idle";
      activeBet = 0;
      ui.busy(false);
      ui.setGoText(freePlay ? "Начать партию" : "Ставка и начало");
      ui.info("Подкидной Дурак · 1 на 1 против ИИ");
      drawTable();
    });
  }

  /* ---------- Кнопки действий ---------- */
  function updateButtons() {
    if (state === "player_turn") {
      const hasTable = table.length > 0;
      const needDefense = hasTable && table[hasTable - 1].def === null;
      if (needDefense) {
        // Защита
        ui.setGoText(selectedCard !== null ? "Защититься" : "Выберите карту для защиты");
        ui.busy(false);
      } else {
        // Атака
        if (selectedCard !== null) {
          ui.setGoText("Атаковать / подкинуть");
        } else {
          ui.setGoText("Выберите карту");
        }
        ui.busy(false);
      }
    } else {
      ui.busy(true);
    }
  }

  // Клик по карте игрока — выбор
  ui.canvas.addEventListener("click", (e) => {
    if (state !== "player_turn") return;
    const rect = ui.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const cardY = size - 62;
    if (y < cardY || y > cardY + 52) return;
    const idx = Math.floor((x - 12) / 30);
    if (idx < 0 || idx >= playerHand.length) return;
    haptic("light");
    selectedCard = idx === selectedCard ? null : idx;
    drawTable();
    updateButtons();
  });

  ui.onGo(async () => {
    if (state === "idle") {
      if (freePlay) {
        activeBet = 0;
        startGame();
        return;
      }
      // Ставка: банк = ставка × 2, комиссия 5% взимается при победе
      if (!ui.validAmount()) {
        haptic("warning");
        ui.error(`Ставка ${cfg.min_bet}–${cfg.max_bet} ★`);
        return;
      }
      const bet = ui.amount();
      try {
        const res = await api.placeBet("durak", bet, {});
        setBalance(res.balance);
        activeBet = bet;
      } catch (e) {
        haptic("error");
        return ui.error(e.message);
      }
      ui.busy(true);
      startGame();
      updateButtons();
      return;
    }

    if (state !== "player_turn") return;
    if (selectedCard === null) {
      haptic("warning");
      ui.error("Выберите карту");
      return;
    }
    ui.error("");

    const hasTable = table.length > 0;
    const needDefense = hasTable && table[hasTable - 1].def === null;

    if (needDefense) {
      // Защита
      const def = playerHand[selectedCard];
      const atk = table[hasTable - 1].atk;
      if (!beats(def, atk, trump)) {
        haptic("warning");
        return ui.error("Эта карта не бьёт атаку");
      }
      playerHand.splice(selectedCard, 1);
      table[table.length - 1].def = def;
      selectedCard = null;
      drawTable();
      haptic("success");
      // Может ли бот подкинуть? — упрощённо: нет, идём в endRound
      // Но игрок мог подкинуть себе? В подкидном: после защиты можно подкинуть ещё
      // Упрощаем: заканчиваем раунд
      setTimeout(() => endRound(), 500);
      return;
    }

    // Атака
    playerAttack(selectedCard);
  });

  return {
    destroy() {
      destroyed = true;
      pool.cancelAll();
      particles.clear();
    },
  };
}