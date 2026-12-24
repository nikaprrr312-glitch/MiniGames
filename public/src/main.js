import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/components.css";

import { createApi } from "./api.js";
import {
  initTheme,
  showToast,
  haptic,
  animateNumber,
  pulseElement,
} from "./js/ui.js";
import { setupPayments } from "./js/payments-handler.js";
import {
  createLobby, loadLobbies, findLobby, shareLobbyLink,
  copyToClipboard, renderLobbyCard,
} from "./js/lobby.js";
import { fmt } from "./games/solo/shared.js";
import { getRules } from "./games/solo/game-rules.js";
import * as dice from "./games/solo/dice.js";
import * as coin from "./games/solo/coin.js";
import * as mines from "./games/solo/mines.js";
import * as guess from "./games/solo/guess.js";
import * as arcade from "./games/solo/arcade.js";
import * as roundGames from "./games/solo/round-games.js";
import * as durak from "./games/solo/durak.js";
import * as extra from "./games/solo/extra-games.js";
import * as miniGames from "./games/solo/mini-games.js";

const tg = window.Telegram?.WebApp;
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const LS_KEY = "game_profile";
const LS_DEMO_BAL = "demo_stars_balance";
const NICK_RE = /^[A-Za-z0-9_]{3,16}$/;

const BOT_USERNAME = "AgentHiRobot";
const MINI_APP_NAME = "";

function buildMiniAppLink(startParam = "") {
  const base = MINI_APP_NAME
    ? `https://t.me/${BOT_USERNAME}/${MINI_APP_NAME}`
    : `https://t.me/${BOT_USERNAME}`;
  return startParam ? `${base}?startapp=${encodeURIComponent(startParam)}` : base;
}

const MODULES = {
  dice, coin, mines, guess,
  crash: roundGames, wheel: roundGames, jackpot: roundGames, roulette: roundGames,
  plinko: arcade, hilo: arcade, safe: arcade, tower: arcade,
  rps: arcade, penalty: arcade, blackjack: arcade, thimbles: arcade,
  durak, poker: extra, keno: extra, baccarat: extra,
  evenodd: miniGames, sumdice: miniGames, threecoins: miniGames, lotto: miniGames,
};

const ALL_GAMES = [
  // ── Solo (все бесплатные)
  { slug: "dice",      variant: "exact",  title: "Кости: Точное число",   icon: "🎲", odds: "5,7×",   chance: "17 %",  modes: ["solo"] },
  { slug: "dice",      variant: "range",  title: "Кости: Диапазон",       icon: "🎲", odds: "1,9×",   chance: "67 %",  modes: ["solo"] },
  { slug: "dice",      variant: "low",    title: "Кости: Меньше 4",       icon: "🎲", odds: "1,9×",   chance: "50 %",  modes: ["solo"] },
  { slug: "dice",      variant: "high",   title: "Кости: Больше 3",       icon: "🎲", odds: "1,9×",   chance: "50 %",  modes: ["solo"] },
  { slug: "dice",      variant: "double", title: "Кости: Дубль",          icon: "🎲", odds: "5,7×",   chance: "17 %",  modes: ["solo"] },
  { slug: "coin",      variant: "std",    title: "Монетка",               icon: "🪙", odds: "1,9×",   chance: "50 %",  modes: ["solo"] },
  { slug: "coin",      variant: "best",   title: "Монетка: до 2 побед",   icon: "🪙", odds: "1,9×",   chance: "50 %",  modes: ["solo"] },
  { slug: "mines",     variant: "3x3",    title: "Мины 3×3",              icon: "💣", odds: "до 5×",  chance: "77 %",  modes: ["solo"] },
  { slug: "mines",     variant: "5x5",    title: "Мины 5×5",              icon: "💣", odds: "до 24×", chance: "88 %",  modes: ["solo"] },
  { slug: "mines",     variant: "7x7",    title: "Мины 7×7",              icon: "💣", odds: "до 50×", chance: "92 %",  modes: ["solo"] },
  { slug: "mines",     variant: "5x5h",   title: "Мины 5×5 · Хард",       icon: "💣", odds: "до 12×", chance: "80 %",  modes: ["solo"] },
  { slug: "guess",     variant: "1-10",   title: "Угадай 1–10",           icon: "🎯", odds: "9,5×",   chance: "10 %",  modes: ["solo"] },
  { slug: "guess",     variant: "1-50",   title: "Угадай 1–50",           icon: "🎯", odds: "47×",    chance: "2 %",   modes: ["solo"] },
  { slug: "guess",     variant: "1-100",  title: "Угадай 1–100",          icon: "🎯", odds: "95×",    chance: "1 %",   modes: ["solo"] },
  // ── Новые solo
  { slug: "evenodd",    variant: "std",   title: "Чёт / Нечет",           icon: "🔢", odds: "1,9×",   chance: "50 %",  modes: ["solo"] },
  { slug: "sumdice",    variant: "std",   title: "Сумма костей",          icon: "🎲", odds: "до 17×", chance: "Разная", modes: ["solo"] },
  { slug: "threecoins", variant: "std",   title: "3 монетки",             icon: "🪙", odds: "7,0×",   chance: "12,5 %", modes: ["solo"] },
  { slug: "lotto",      variant: "6-45",  title: "Лото 6/45",             icon: "🎰", odds: "до 1000×", chance: "Редко", modes: ["solo"] },
  // ── Казино-автоматы (раунды) — теперь все поддерживают Дуо и Мульти
  { slug: "crash",      variant: "std",   title: "Crash Ракета",          icon: "🚀", odds: "до 10×", chance: "Динамика", modes: ["solo", "duo", "multi"] },
  { slug: "crash",      variant: "turbo", title: "Crash · Турбо",         icon: "🚀", odds: "до 20×", chance: "Динамика", modes: ["solo"] },
  { slug: "wheel",      variant: "std",   title: "Колесо Фортуны",        icon: "🎡", odds: "1,9×",   chance: "50 %",     modes: ["solo", "duo", "multi"] },
  { slug: "wheel",      variant: "high",  title: "Колесо · Хайроллер",    icon: "🎡", odds: "1,9×",   chance: "50 %",     modes: ["solo"] },
  { slug: "jackpot",    variant: "x5",    title: "Джекпот ×5",            icon: "💰", odds: "до 5×",  chance: "Редко",    modes: ["solo", "duo", "multi"] },
  { slug: "roulette",   variant: "eu",    title: "Рулетка",               icon: "🎰", odds: "1,9×",   chance: "50 %",     modes: ["solo", "duo", "multi"] },
  { slug: "roulette",   variant: "us",    title: "Рулетка · Американская", icon: "🎰", odds: "1,9×",  chance: "48 %",     modes: ["solo"] },
  // ── Пошаговые
  { slug: "plinko",     variant: "7",     title: "Plinko 7",              icon: "⚪", odds: "до 5×",  chance: "Каскад",   modes: ["solo"] },
  { slug: "plinko",     variant: "9",     title: "Plinko 9",              icon: "⚪", odds: "до 10×", chance: "Каскад",   modes: ["solo"] },
  { slug: "hilo",       variant: "std",   title: "Больше/Меньше",         icon: "🃏", odds: "1,9×",   chance: "50 %",     modes: ["solo"] },
  { slug: "hilo",       variant: "turbo", title: "Больше/Меньше · Турбо", icon: "🃏", odds: "3,8×",   chance: "50 %",     modes: ["solo"] },
  { slug: "safe",       variant: "4",     title: "Взлом сейфа 4",         icon: "🔐", odds: "3,8×",   chance: "25 %",     modes: ["solo"] },
  { slug: "safe",       variant: "6",     title: "Взлом сейфа 6",         icon: "🔐", odds: "5,7×",   chance: "17 %",     modes: ["solo"] },
  { slug: "tower",      variant: "5",     title: "Башня 5",               icon: "🧗", odds: "до 5×",  chance: "50 %",     modes: ["solo"] },
  { slug: "tower",      variant: "8",     title: "Башня 8",               icon: "🧗", odds: "до 15×", chance: "50 %",     modes: ["solo"] },
  { slug: "tower",      variant: "12",    title: "Башня 12",              icon: "🧗", odds: "до 50×", chance: "50 %",     modes: ["solo"] },
  { slug: "rps",        variant: "classic", title: "Камень-Ножницы-Бумага", icon: "✊", odds: "1,9×", chance: "33 %",    modes: ["solo", "duo", "multi"] },
  { slug: "rps",        variant: "turbo", title: "КНБ · Турбо",           icon: "✊", odds: "3,8×",   chance: "33 %",     modes: ["solo"] },
  { slug: "penalty",    variant: "classic", title: "Пенальти",            icon: "⚽", odds: "1,9×",   chance: "83 %",     modes: ["solo"] },
  { slug: "penalty",    variant: "hard",  title: "Пенальти · Хард",       icon: "⚽", odds: "2,5×",   chance: "67 %",     modes: ["solo"] },
  { slug: "blackjack",  variant: "classic", title: "Блэкджек 21",         icon: "🃑", odds: "1,9×",   chance: "~45 %",    modes: ["solo", "duo", "multi"] },
  { slug: "blackjack",  variant: "turbo", title: "Блэкджек · Турбо",      icon: "🃑", odds: "2,5×",   chance: "~45 %",    modes: ["solo"] },
  { slug: "thimbles",   variant: "3",     title: "Напёрстки 3",           icon: "🥤", odds: "2,8×",   chance: "33 %",     modes: ["solo"] },
  { slug: "thimbles",   variant: "5",     title: "Напёрстки 5",           icon: "🥤", odds: "5,5×",   chance: "20 %",     modes: ["solo"] },
  // ── Дурак — МУЛЬТИ
  { slug: "durak",      variant: "classic", title: "Дурак · Подкидной",   icon: "🃏", odds: "1,9×",   chance: "50 %",     modes: ["solo", "duo", "multi"] },
  { slug: "durak",      variant: "perevod", title: "Дурак · Переводной",  icon: "🃏", odds: "1,9×",   chance: "50 %",     modes: ["solo", "duo", "multi"] },
  // ── Карточные
  { slug: "poker",      variant: "video", title: "Видеопокер",            icon: "🎰", odds: "до 250×", chance: "~45 %",   modes: ["solo"] },
  { slug: "keno",       variant: "classic", title: "Кено",                icon: "🎲", odds: "до 1000×", chance: "Редко",  modes: ["solo"] },
  { slug: "baccarat",   variant: "classic", title: "Баккара",             icon: "🎴", odds: "1,9×",   chance: "45 %",     modes: ["solo", "duo", "multi"] },
];

const card = document.getElementById("app-card") || document.querySelector(".card");

let session = null;
let profile = { id: "guest", nickname: "Игрок", balance: 1000 };
let currentGame = null;
let lastShownBalance = 0;
let lobbyMode = "bets";
let formatFilter = "all";
let serverGamesMap = {};
let guestMode = true;
let currencyMode = "stars";
let stats = { played: 0, wins: 0 };

const rawApi = createApi({
  url: SUPABASE_URL,
  anonKey: ANON_KEY,
  getToken: () => session?.token,
  reauth: authenticate,
});

function getCommissionRate(bank) {
  if (bank < 200) return 0.05;
  if (bank < 2000) return 0.04;
  return 0.03;
}
function commissionPayout(bank) {
  return Math.round(bank * (1 - getCommissionRate(bank)));
}

async function patchBalanceToServer(nextBalance) {
  if (guestMode || !session?.token) return;
  try {
    await pgrest(`?telegram_id=eq.${session.telegramId}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ balance: Math.max(0, Math.round(Number(nextBalance) || 0)) }),
    });
  } catch (e) { console.warn("[balance sync]", e); }
}

const localBetSessions = new Map();
const api = {
  fetchGames: () => rawApi.fetchGames(),

  async placeBet(slug, amount, payload) {
    const isNativeServer = ["dice", "coin", "mines", "guess"].includes(slug);
    if (!guestMode && session?.token && isNativeServer) {
      return rawApi.placeBet(slug, amount, payload);
    }
    const bet = Number(amount);
    const cur = Number(profile?.balance ?? 0);
    if (bet > cur) throw new Error("Недостаточно ★ на балансе. Пополните в Кошельке.");
    const nextBal = cur - bet;
    setBalance(nextBal);
    patchBalanceToServer(nextBal);
    const sid = "demo_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6);
    localBetSessions.set(sid, { slug, amount: bet, payload, opened: [], mines: [] });
    if (slug === "mines") {
      const m = new Set();
      while (m.size < 3) m.add(Math.floor(Math.random() * 25));
      localBetSessions.get(sid).mines = [...m];
    }
    try {
      const meta = JSON.parse(localStorage.getItem("player_meta") || "{}");
      meta.totalBets = (meta.totalBets || 0) + bet;
      meta.totalLost = (meta.totalLost || 0) + bet;
      if (!meta.joinedAt) meta.joinedAt = new Date().toISOString();
      localStorage.setItem("player_meta", JSON.stringify(meta));
    } catch {}
    return { session_id: sid, balance: nextBal };
  },

  async creditArcadeWin(payout, title) {
    const nextBal = Number(profile?.balance ?? 0) + Number(payout);
    recordRound(true, payout, title || "Игра");
    patchBalanceToServer(nextBal);
    return { balance: nextBal };
  },

  async refundArcadeBet(amount) {
    const refund = Number(amount) || 0;
    const nextBal = Number(profile?.balance ?? 0) + refund;
    patchBalanceToServer(nextBal);
    return { balance: nextBal, payout: refund };
  },

  async finishBet(sid, action, extra = {}) {
    if (!guestMode && session?.token && !String(sid).startsWith("demo_") && sid !== "arcade") {
      return rawApi.finishBet(sid, action, extra);
    }
    const cur = Number(profile?.balance ?? 0);
    if (sid === "arcade") {
      const payout = Math.round(Number(extra.amount || 0) * Number(extra.mult || 0));
      recordRound(payout > 0, payout, extra.title || "Игра");
      const nextBal = cur + payout;
      patchBalanceToServer(nextBal);
      return { balance: nextBal, win: payout > 0, payout };
    }
    const s = localBetSessions.get(sid);
    if (!s) throw new Error("Сессия игры завершена");
    if (s.slug === "dice") {
      localBetSessions.delete(sid);
      const roll = 1 + Math.floor(Math.random() * 6);
      const win = s.payload?.type === "exact"
        ? roll === s.payload.value
        : roll >= s.payload.from && roll <= s.payload.to;
      const mult = s.payload?.type === "exact" ? 5.7 : 1.9;
      const payout = win ? Math.round(s.amount * mult) : 0;
      recordRound(win, payout, "Кости");
      return { balance: cur + payout, win, payout, result: { roll } };
    }
    if (s.slug === "coin") {
      localBetSessions.delete(sid);
      const flip = Math.random() < 0.5 ? "heads" : "tails";
      const win = flip === s.payload;
      const payout = win ? Math.round(s.amount * 1.9) : 0;
      recordRound(win, payout, "Монетка");
      return { balance: cur + payout, win, payout, result: { flip } };
    }
    if (s.slug === "guess") {
      localBetSessions.delete(sid);
      const number = 1 + Math.floor(Math.random() * 100);
      const win = number === s.payload;
      const payout = win ? Math.round(s.amount * 95) : 0;
      recordRound(win, payout, "Угадай число");
      return { balance: cur + payout, win, payout, result: { number } };
    }
    if (s.slug === "mines") {
      if (action === "cancel") {
        localBetSessions.delete(sid);
        return { balance: cur + s.amount, finished: true, win: false, payout: 0, result: { opened: s.opened, mines: s.mines } };
      }
      if (action === "cashout") {
        localBetSessions.delete(sid);
        const mult = calcMinesMult(s.opened.length);
        const payout = Math.round(s.amount * mult);
        recordRound(true, payout, "Мины 5×5");
        return { balance: cur + payout, finished: true, win: true, multiplier: mult, payout, result: { opened: s.opened, mines: s.mines } };
      }
      if (action === "open") {
        const cell = extra.cell;
        if (s.mines.includes(cell)) {
          localBetSessions.delete(sid);
          recordRound(false, 0, "Мины 5×5");
          return { balance: cur, finished: true, win: false, multiplier: 0, payout: 0, result: { opened: s.opened, mines: s.mines } };
        }
        s.opened.push(cell);
        return { balance: cur, finished: false, opened: s.opened, multiplier: calcMinesMult(s.opened.length) };
      }
    }
    throw new Error("Неизвестная игра");
  },
};

const payments = setupPayments({
  tg,
  supabaseUrl: SUPABASE_URL,
  anonKey: ANON_KEY,
  getToken: () => session?.token,
  onBalanceUpdate: (balance) => { setBalance(balance); patchBalanceToServer(balance); },
  prependTx: (label, delta) => prependTx(label, delta),
  showToast, haptic, formatBalanceText,
});

function calcMinesMult(openedCount) {
  let prob = 1;
  for (let i = 0; i < openedCount; i++) prob *= (22 - i) / (25 - i);
  return Number((0.95 / prob).toFixed(2));
}

function recordRound(win, payout, title) {
  stats.played += 1;
  if (win) { stats.wins += 1; if (payout > 0) prependTx(`Победа · ${title}`, payout); }
  try {
    const meta = JSON.parse(localStorage.getItem("player_meta") || "{}");
    if (!meta.joinedAt) meta.joinedAt = new Date().toISOString();
    meta.totalWon = (meta.totalWon || 0) + (win ? payout : 0);
    meta.biggestWin = Math.max(meta.biggestWin || 0, payout || 0);
    if (title) {
      meta.gameCounts = meta.gameCounts || {};
      meta.gameCounts[title] = (meta.gameCounts[title] || 0) + 1;
      let best = "—", bestN = 0;
      for (const [k, v] of Object.entries(meta.gameCounts)) {
        if (v > bestN) { best = k; bestN = v; }
      }
      meta.favorite = best;
    }
    localStorage.setItem("player_meta", JSON.stringify(meta));
  } catch {}
}

function prependTx(label, delta) {
  const list = document.getElementById("tx-list");
  if (!list) return;
  const isPos = delta >= 0;
  let suffix = "★";
  if (/USDT/i.test(label)) suffix = "USDT";
  else if (/\bTON\b/.test(label)) suffix = "TON";
  const el = document.createElement("div");
  el.className = "tx-item";
  el.innerHTML = `<span>${label}</span><span class="${isPos ? "tx-item__pos" : "tx-item__neg"}">${isPos ? "+" : "−"}${fmt(Math.abs(delta))} ${suffix}</span>`;
  list.prepend(el);
}

function showModal({ title, bodyHtml, actions }) {
  const root = document.getElementById("sheet-root");
  if (!root) return Promise.resolve("");
  return new Promise((resolve) => {
    const btnsHtml = actions
      .map((a, i) =>
        `<button class="btn ${i === actions.length - 1 && actions.length > 1 ? "btn--secondary" : ""}" data-val="${a.value}" type="button">${a.label}</button>`
      ).join("");
    root.innerHTML = `
      <div class="sheet-backdrop">
        <div class="sheet">
          <h3 class="card__title">${title}</h3>
          <div>${bodyHtml}</div>
          <div style="display:flex; flex-direction:column; gap:8px;">${btnsHtml}</div>
        </div>
      </div>`;
    const close = (val) => { root.innerHTML = ""; resolve(val); };
    root.querySelector(".sheet-backdrop")?.addEventListener("click", (e) => {
      if (e.target.classList.contains("sheet-backdrop")) close("");
    });
    root.querySelectorAll("[data-val]").forEach((btn) => {
      btn.addEventListener("click", () => { haptic("light"); close(btn.dataset.val); });
    });
  });
}

function showRules(slug) {
  const r = getRules(slug);
  const tips = r.tips?.length
    ? `<ul style="margin:8px 0 0 16px; padding:0; color:var(--text-secondary); font-size:13px; line-height:1.6;">${r.tips.map((t) => `<li>${t}</li>`).join("")}</ul>`
    : "";
  return showModal({
    title: `📖 ${r.title} — правила`,
    bodyHtml: `<p class="card__hint" style="line-height:1.5;">${r.text}</p>${tips}`,
    actions: [{ label: "Понятно", value: "" }],
  });
}

function applyTelegramTheme() {
  for (const [key, value] of Object.entries(tg?.themeParams ?? {})) {
    if (value) document.documentElement.style.setProperty(`--tg-theme-${key.replace(/_/g, "-")}`, value);
  }
}

function formatBalanceText(v) {
  const num = Number(v) || 0;
  if (currencyMode === "usdt") {
    return `${(num * 0.013).toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDT`;
  }
  return `${fmt(num)} ★`;
}

function setBalance(v) {
  const next = Math.max(0, Math.round(Number(v) || 0));
  const prev = lastShownBalance;
  if (profile) profile.balance = next;
  lastShownBalance = next;
  if (guestMode) localStorage.setItem(LS_DEMO_BAL, String(next));
  document.querySelectorAll("[data-balance]").forEach((el) => {
    if (Math.abs(next - prev) >= 1) {
      animateNumber(el, prev, next, 360, (val) => formatBalanceText(Math.round(val)));
    } else {
      el.textContent = formatBalanceText(next);
    }
    pulseElement(el.classList.contains("topbar__value") ? el : el.closest(".wallet-card") || el);
  });
}

function updateTopbarProfile() {
  const nickEl = document.getElementById("topbar-nick");
  const avatarEl = document.getElementById("topbar-avatar");
  const tgUser = tg?.initDataUnsafe?.user;
  const name = profile?.nickname || tgUser?.first_name || "Профиль";
  if (nickEl) nickEl.textContent = guestMode ? `${name} · DEMO` : name;
  if (avatarEl) {
    if (tgUser?.photo_url) avatarEl.innerHTML = `<img src="${tgUser.photo_url}" alt="">`;
    else avatarEl.textContent = name.slice(0, 1).toUpperCase();
  }
}

function switchTab(targetTab) {
  if (currentGame && targetTab !== "games") {
    currentGame.destroy?.();
    currentGame = null;
    tg?.BackButton?.hide();
    card.dataset.needMenu = "1";
  }
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("is-active", t.dataset.tab === targetTab));
  document.querySelectorAll(".panel").forEach((p) => p.classList.toggle("is-active", p.dataset.panel === targetTab));
  if (targetTab === "games" && card.dataset.needMenu === "1") {
    delete card.dataset.needMenu;
    showMenu().catch((e) => renderError(e.message));
  }
  if (targetTab === "duels") renderDuelPanel();
}

async function authenticate() {
  if (!tg?.initData) throw new Error("NO_TG_INIT_DATA");
  const res = await fetch(`${SUPABASE_URL}/functions/v1/auth`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ initData: tg.initData }),
  });
  if (res.status === 403) throw new Error("Сессия Telegram недействительна. Перезапустите Mini App.");
  if (!res.ok) throw new Error(`Ошибка аутентификации (${res.status}).`);
  const { user, token } = await res.json();
  session = { token, telegramId: user.id };
}

async function pgrest(query, init = {}, retried = false) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/profiles${query}`, {
    ...init,
    headers: {
      apikey: ANON_KEY,
      Authorization: `Bearer ${session.token}`,
      "Content-Type": "application/json",
      ...init.headers,
    },
  });
  if (res.status === 401 && !retried) { await authenticate(); return pgrest(query, init, true); }
  return res;
}

async function fetchProfile() {
  const res = await pgrest(`?telegram_id=eq.${session.telegramId}&select=id,nickname,balance`);
  if (!res.ok) throw new Error(`Не удалось загрузить профиль (${res.status}).`);
  const rows = await res.json();
  return rows[0] ?? null;
}
async function createProfile(nickname) {
  const res = await pgrest("", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ telegram_id: session.telegramId, nickname }),
  });
  if (res.status === 409) throw new Error("Этот ник уже занят.");
  if (!res.ok) throw new Error(`Не удалось создать профиль (${res.status}).`);
  const rows = await res.json();
  return rows[0];
}
function saveCache(p) { localStorage.setItem(LS_KEY, JSON.stringify({ id: p.id, nickname: p.nickname })); }
function loadCache() {
  try { const p = JSON.parse(localStorage.getItem(LS_KEY)); return p?.id && p?.nickname ? p : null; }
  catch { return null; }
}

function renderLoading() {
  card.innerHTML = `
    <div style="display:flex; flex-direction:column; align-items:center; justify-content:center; min-height:220px; text-align:center; gap:12px;">
      <div class="spinner"></div>
      <h1 class="card__title">Загрузка…</h1>
      <p class="card__hint">Проверяем сессию Telegram</p>
    </div>`;
}
function renderError(message) {
  card.innerHTML = `
    <div class="card">
      <h1 class="card__title">Не получилось</h1>
      <p class="card__hint" id="error-text"></p>
      <button class="btn" id="retry-btn" type="button">Повторить</button>
    </div>`;
  document.getElementById("error-text").textContent = message;
  document.getElementById("retry-btn")?.addEventListener("click", () => { haptic("light"); boot(); });
}
function renderNickname() {
  card.innerHTML = `
    <div class="card">
      <h1 class="card__title">Придумайте ник</h1>
      <p class="card__hint">3–16 символов: латиница, цифры, подчёркивание</p>
      <input id="nickname-input" class="field" type="text" maxlength="16" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="например, player_one">
      <button id="nickname-submit" class="btn" type="button">Играть</button>
      <p class="error" id="nickname-error"></p>
    </div>`;
  const input = document.getElementById("nickname-input");
  const btn = document.getElementById("nickname-submit");
  const err = document.getElementById("nickname-error");
  const submit = async () => {
    const nickname = input.value.trim();
    if (!NICK_RE.test(nickname)) {
      err.textContent = "Ник: 3–16 символов, A–Z, a–z, 0–9 и _.";
      haptic("warning"); return;
    }
    btn.disabled = input.disabled = true; err.textContent = "";
    try {
      profile = await createProfile(nickname);
      saveCache(profile);
      updateTopbarProfile();
      lastShownBalance = Number(profile.balance) || 0;
      setBalance(profile.balance);
      showToast("Профиль создан!", "success");
      haptic("success");
      await showMenu();
    } catch (e) {
      err.textContent = e.message;
      btn.disabled = input.disabled = false;
      haptic("error");
    }
  };
  btn.addEventListener("click", submit);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
  input.focus();
}

async function showMenu() {
  currentGame?.destroy?.();
  currentGame = null;
  tg?.BackButton?.hide();
  switchTab("games");

  if (!guestMode && !Object.keys(serverGamesMap).length) {
    try {
      const list = await api.fetchGames();
      list.forEach((g) => { serverGamesMap[g.slug] = g; });
    } catch {}
  }

  const isFree = lobbyMode === "free" || formatFilter === "free";
  const soloForcedFree = formatFilter === "solo";

  function passesFilter(g) {
    if (formatFilter === "all") return true;
    if (formatFilter === "free") return true;
    if (formatFilter === "solo") return g.modes.includes("solo");
    if (formatFilter === "duo") return g.modes.includes("duo");
    if (formatFilter === "multi") return g.modes.includes("multi");
    return true;
  }
  const filteredGames = ALL_GAMES.filter(passesFilter);

  const formatLabels = {
    all: "все игры", free: "бесплатный режим",
    solo: "1 игрок · тренировка", duo: "1 на 1 с другом", multi: "3–8 игроков",
  };

  const tilesHtml = filteredGames.map((g) => {
    let badge;
    if (isFree || soloForcedFree) badge = "FREE";
    else badge = g.odds;
    const sub = isFree || soloForcedFree ? formatLabels[formatFilter] : `Шанс ${g.chance}`;
    const safeTitle = g.title.replace(/"/g, "&quot;");
    return `
      <button class="game-tile" data-slug="${g.slug}" data-variant="${g.variant || ""}" type="button" title="${safeTitle}">
        <span class="game-tile__help" data-help="${g.slug}" role="button" aria-label="Правила">?</span>
        <div class="game-tile__top">
          <span class="game-tile__name">${g.icon} ${g.title}</span>
          <span class="game-tile__odds">${badge}</span>
        </div>
        <span class="game-tile__chance">${sub}</span>
      </button>`;
  }).join("");

  card.innerHTML = `
    <div class="card">
      <div>
        <h1 class="card__title" id="greeting">Привет!</h1>
        <p class="card__hint" style="margin-top:4px;">
          ${isFree
            ? (soloForcedFree ? "Соло-игры — бесплатные (тренировка). Для ставок выберите Дуо или Мульти." : "Игра на интерес без списания баланса")
            : "Казино-автоматы: house edge ~5% · раунды каждые ~30 сек"}
        </p>
      </div>

      <div class="mode-switch">
        <button class="mode-switch__btn ${!isFree && !soloForcedFree ? "is-active" : ""}" data-mode="bets" type="button" ${soloForcedFree ? "disabled" : ""}>★ На ставки</button>
        <button class="mode-switch__btn ${isFree || soloForcedFree ? "is-active" : ""}" data-mode="free" type="button">🎮 Без ставок</button>
      </div>

      <div class="filter-row" style="grid-template-columns: repeat(5, 1fr);">
        <button class="filter-pill ${formatFilter === "all"   ? "is-active" : ""}" data-fmt="all"   type="button">Все</button>
        <button class="filter-pill ${formatFilter === "free"  ? "is-active" : ""}" data-fmt="free"  type="button">Free</button>
        <button class="filter-pill ${formatFilter === "solo"  ? "is-active" : ""}" data-fmt="solo"  type="button">Соло</button>
        <button class="filter-pill ${formatFilter === "duo"   ? "is-active" : ""}" data-fmt="duo"   type="button">Дуо</button>
        <button class="filter-pill ${formatFilter === "multi" ? "is-active" : ""}" data-fmt="multi" type="button">Мульти</button>
      </div>

      <p class="card__hint" style="font-size:12px;">
        ${filteredGames.length} игр · нажмите <b>?</b> на карточке для правил
      </p>

      <div class="games-grid">${tilesHtml}</div>
    </div>`;

  document.getElementById("greeting").textContent = `Привет, ${profile.nickname}`;
  setBalance(profile.balance);

  card.querySelectorAll(".mode-switch__btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.disabled) {
        haptic("warning");
        showToast("В Соло-режиме ставки недоступны — выберите Дуо или Мульти", "info");
        return;
      }
      if (lobbyMode === btn.dataset.mode) return;
      haptic("selection");
      lobbyMode = btn.dataset.mode;
      if (formatFilter === "solo") formatFilter = "all";
      showMenu();
    });
  });

  card.querySelectorAll(".filter-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (formatFilter === btn.dataset.fmt) return;
      haptic("selection");
      formatFilter = btn.dataset.fmt;
      showMenu();
    });
  });

  card.querySelectorAll(".game-tile").forEach((tile) => {
    tile.addEventListener("click", (e) => {
      const help = e.target.closest(".game-tile__help");
      if (help) {
        e.stopPropagation();
        haptic("light");
        showRules(help.dataset.help);
        return;
      }
      haptic("light");
      const slug = tile.dataset.slug;
      const variant = tile.dataset.variant || "";
      const meta = ALL_GAMES.find((x) => x.slug === slug && (x.variant || "") === variant);
      if (!meta) return;

      const soloOnly = meta.modes.length === 1 && meta.modes[0] === "solo";
      const effectiveFree = soloForcedFree || lobbyMode === "free" || soloOnly;

      const srv = serverGamesMap[slug] || {
        slug, title: meta.title,
        config: { min_bet: 10, max_bet: 5000, commission: 0.05 },
      };
      const gameObj = { ...srv, title: meta.title, variant: meta.variant, modes: meta.modes };
      openGame(gameObj, effectiveFree, meta);
    });
  });
}

/* ═══════════════ ДУЭЛИ / ЛОББИ ═══════════════ */
function renderDuelPanel() {
  const panel = document.querySelector('[data-panel="duels"] .card');
  if (!panel) return;

  const lobbies = loadLobbies();
  const cardsHtml = lobbies.length
    ? lobbies.map((l) => renderLobbyCard(l)).join("")
    : `<div class="card__hint" style="text-align:center; padding:20px 0;">Пока нет лобби. Создайте первое!</div>`;

  panel.innerHTML = `
    <div style="display:flex; align-items:center; justify-content:space-between; gap:10px;">
      <div>
        <h2 class="card__title">Дуэли и лобби</h2>
        <p class="card__hint">Создайте комнату, отправьте ссылку другу</p>
      </div>
      <button class="btn-pill btn-pill--accept" id="btn-create-duel" type="button">+ Создать</button>
    </div>

    <div class="lobby-join">
      <input id="lobby-code-input" class="field" type="text" maxlength="6" placeholder="Код лобби (6 символов)" autocomplete="off" autocapitalize="characters" style="text-transform:uppercase; text-align:center; letter-spacing:2px; font-family:var(--font-mono); font-weight:800;">
      <button class="btn btn--secondary" id="btn-join-lobby" type="button">Войти по коду</button>
    </div>

    <div class="duel-list" id="duel-list">
      ${cardsHtml}
    </div>
  `;

  panel.querySelector("#btn-create-duel")?.addEventListener("click", () => {
    haptic("light");
    openLobbySetup();
  });

  panel.querySelector("#btn-join-lobby")?.addEventListener("click", () => {
    haptic("light");
    const code = (panel.querySelector("#lobby-code-input")?.value || "").trim().toUpperCase();
    if (code.length !== 6) {
      return showToast("Код должен быть 6 символов", "warning");
    }
    const found = findLobby(code);
    if (!found) {
      showToast(`Лобби ${code} не найдено (в этом браузере)`, "error");
      return;
    }
    showToast(`Найдено лобби «${found.gameTitle}»`, "success");
    const meta = ALL_GAMES.find((x) => x.slug === found.game);
    if (!meta) return showToast("Игра не найдена", "error");
    const srv = serverGamesMap[found.game] || {
      slug: found.game, title: meta.title,
      config: { min_bet: 10, max_bet: 5000, commission: 0.05 },
    };
    openGame({ ...srv, title: meta.title, variant: meta.variant, modes: meta.modes }, found.bet === 0, meta);
  });

  panel.querySelectorAll("[data-copy-code]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const code = btn.dataset.copyCode;
      const ok = await copyToClipboard(code);
      showToast(ok ? `Код ${code} скопирован` : "Не удалось скопировать", ok ? "success" : "error");
      haptic("light");
    });
  });

  panel.querySelectorAll("[data-copy-link]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const lobby = lobbies.find((l) => l.code === btn.dataset.copyLink);
      if (!lobby) return;
      const link = buildMiniAppLink(`lobby_${lobby.code}`);
      const ok = await copyToClipboard(link);
      if (ok) showToast("Ссылка скопирована", "success");
      else showToast("Не удалось скопировать", "error");
      haptic("light");
    });
  });
}

function openLobbySetup() {
  const root = document.getElementById("sheet-root");
  if (!root) return;

  const lobbyGames = ALL_GAMES.filter((g) => g.modes.includes("duo") || g.modes.includes("multi"));
  const seen = new Set();
  const uniqueGames = lobbyGames.filter((g) => {
    if (seen.has(g.slug)) return false;
    seen.add(g.slug);
    return true;
  });

  const gamesOptions = uniqueGames.map((g) =>
    `<option value="${g.slug}">${g.icon} ${g.title}</option>`
  ).join("");

  root.innerHTML = `
    <div class="sheet-backdrop">
      <div class="sheet">
        <h3 class="card__title">Настройка лобби</h3>
        <p class="card__hint">Выберите параметры — потом можно будет поделиться кодом с другом</p>

        <div class="lobby-form">
          <label class="lobby-form__row">
            <span class="lobby-form__label">Игра</span>
            <select id="ls-game" class="field">${gamesOptions}</select>
          </label>

          <label class="lobby-form__row">
            <span class="lobby-form__label">Режим</span>
            <select id="ls-mode" class="field"></select>
          </label>

          <label class="lobby-form__row">
            <span class="lobby-form__label">Ставка (★)</span>
            <input id="ls-bet" class="field" type="number" min="0" step="10" value="100" style="text-align:center; font-family:var(--font-mono);">
          </label>

          <label class="lobby-form__row">
            <span class="lobby-form__label">Раундов (best of)</span>
            <select id="ls-rounds" class="field">
              <option value="1">1 раунд</option>
              <option value="3">до 3 побед</option>
              <option value="5">до 5 побед</option>
            </select>
          </label>

          <label class="lobby-form__row lobby-form__row--check">
            <input id="ls-private" type="checkbox" checked>
            <span class="lobby-form__label">Приватное (только по коду)</span>
          </label>
        </div>

        <div style="display:flex; flex-direction:column; gap:8px;">
          <button class="btn" id="ls-create" type="button">Создать лобби</button>
          <button class="btn btn--secondary" id="ls-cancel" type="button">Отмена</button>
        </div>
      </div>
    </div>
  `;

  const gameSelect = root.querySelector("#ls-game");
  const modeSelect = root.querySelector("#ls-mode");

  function updateModeOptions() {
    const slug = gameSelect.value;
    const meta = uniqueGames.find((g) => g.slug === slug) || uniqueGames[0];
    const hasDuo = meta.modes.includes("duo");
    const hasMulti = meta.modes.includes("multi");
    const currentVal = modeSelect.value;
    let html = "";
    if (hasDuo) html += `<option value="duo">Дуо (1 на 1)</option>`;
    if (hasMulti) html += `<option value="multi">Мульти (3–8 игроков)</option>`;
    if (!html) html = `<option value="">Режим недоступен</option>`;
    modeSelect.innerHTML = html;
    if (hasDuo && currentVal === "duo") modeSelect.value = "duo";
    else if (hasMulti && currentVal === "multi") modeSelect.value = "multi";
    else modeSelect.value = hasDuo ? "duo" : (hasMulti ? "multi" : "");
  }
  gameSelect.addEventListener("change", updateModeOptions);
  updateModeOptions();

  const close = () => { root.innerHTML = ""; };
  root.querySelector("#ls-cancel")?.addEventListener("click", close);
  root.querySelector(".sheet-backdrop")?.addEventListener("click", (e) => {
    if (e.target.classList.contains("sheet-backdrop")) close();
  });
  root.querySelector("#ls-create")?.addEventListener("click", () => {
    haptic("medium");
    const gameSlug = gameSelect.value;
    const mode = modeSelect.value;
    const bet = Number(root.querySelector("#ls-bet").value) || 0;
    const rounds = Number(root.querySelector("#ls-rounds").value) || 1;
    const isPrivate = root.querySelector("#ls-private").checked;

    const meta = uniqueGames.find((g) => g.slug === gameSlug) || uniqueGames[0];
    if (!meta) return showToast("Игра не найдена", "error");

    if (!mode) {
      return showToast("Выберите режим", "warning");
    }
    if (!meta.modes.includes(mode)) {
      return showToast(`«${meta.title}» не поддерживает выбранный режим`, "warning");
    }

    const lobby = createLobby({
      game: meta.slug,
      gameTitle: meta.title,
      gameIcon: meta.icon,
      mode, bet, rounds, isPrivate,
    });

    showLobbyCreated(lobby);
  });
}

function showLobbyCreated(lobby) {
  const root = document.getElementById("sheet-root");
  if (!root) return;

  root.innerHTML = `
    <div class="sheet-backdrop">
      <div class="sheet">
        <h3 class="card__title">✅ Лобби создано</h3>

        <div class="lobby-created">
          <div class="lobby-created__code">
            <span class="lobby-created__label">Код лобби</span>
            <span class="lobby-created__value" id="lc-code">${lobby.code}</span>
            <button class="btn-pill" id="lc-copy-code" type="button">Копировать</button>
          </div>

          <details class="lobby-card__details" open>
            <summary>Настройки лобби (только чтение)</summary>
            <ul class="lobby-card__list">
              <li>Игра: ${lobby.gameIcon} ${lobby.gameTitle}</li>
              <li>Режим: ${lobby.mode === "duo" ? "Дуо (1 на 1)" : "Мульти (3–8)"}</li>
              <li>Ставка: ${lobby.bet} ★</li>
              <li>Раундов: ${lobby.rounds}</li>
              <li>Приватность: ${lobby.isPrivate ? "Только по коду" : "Открытое"}</li>
            </ul>
          </details>

          <p class="card__hint">
            Отправьте другу ссылку или код — он введёт его в разделе «Дуэли» → «Войти по коду».
          </p>
        </div>

        <div style="display:flex; flex-direction:column; gap:8px;">
          <button class="btn" id="lc-share" type="button">Отправить ссылку другу</button>
          <button class="btn btn--secondary" id="lc-copy-link" type="button">Скопировать ссылку</button>
          <button class="btn btn--secondary" id="lc-close" type="button">Закрыть</button>
        </div>
      </div>
    </div>
  `;

  root.querySelector("#lc-copy-code")?.addEventListener("click", async () => {
    const ok = await copyToClipboard(lobby.code);
    showToast(ok ? "Код скопирован" : "Не удалось скопировать", ok ? "success" : "error");
    haptic("light");
  });

  root.querySelector("#lc-share")?.addEventListener("click", () => {
    haptic("light");
    const url = shareLobbyLink(lobby, BOT_USERNAME, MINI_APP_NAME);
    if (tg?.openTelegramLink) tg.openTelegramLink(url);
    else window.open(url, "_blank");
  });

  root.querySelector("#lc-copy-link")?.addEventListener("click", async () => {
    const link = buildMiniAppLink(`lobby_${lobby.code}`);
    const ok = await copyToClipboard(link);
    showToast(ok ? "Ссылка скопирована" : "Не удалось скопировать", ok ? "success" : "error");
    haptic("light");
  });

  const close = () => {
    root.innerHTML = "";
    renderDuelPanel();
  };
  root.querySelector("#lc-close")?.addEventListener("click", close);
  root.querySelector(".sheet-backdrop")?.addEventListener("click", (e) => {
    if (e.target.classList.contains("sheet-backdrop")) close();
  });
}

async function openGame(game, freePlay = false, meta = null) {
  currentGame?.destroy?.();
  renderLoading();
  try {
    const mod = MODULES[game.slug];
    if (!mod?.mount) {
      showToast(`Игра «${game.title}» недоступна`, "error");
      return showMenu();
    }
    tg?.BackButton?.show();
    currentGame = mod.mount({
      root: card, game, balance: profile.balance,
      api, setBalance, freePlay,
      onBack: () => showMenu().catch((e) => renderError(e.message)),
    });
    haptic("medium");
  } catch (e) {
    renderError(e.message);
  }
}

tg?.BackButton?.onClick(() => {
  if (currentGame) showMenu().catch((e) => renderError(e.message));
});

function wireAllButtons() {
  document.querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", () => { haptic("selection"); switchTab(btn.dataset.tab); });
  });

  document.getElementById("btn-profile")?.addEventListener("click", async () => {
    haptic("light");
    const tgId = session?.telegramId || tg?.initDataUnsafe?.user?.id || "Демо-режим";
    const winRate = stats.played ? Math.round((stats.wins / stats.played) * 100) : 0;
    const meta = JSON.parse(localStorage.getItem("player_meta") || "{}");
    const joinedAt = meta.joinedAt || new Date().toISOString();
    const joinedDate = new Date(joinedAt).toLocaleDateString("ru-RU", { day: "2-digit", month: "short", year: "numeric" });
    const totalBets = meta.totalBets || 0;
    const totalWon = meta.totalWon || 0;
    const totalLost = meta.totalLost || 0;
    const profit = totalWon - totalLost;
    const biggestWin = meta.biggestWin || 0;
    const favorite = meta.favorite || "—";
    const profitCls = profit >= 0 ? "tx-item__pos" : "tx-item__neg";
    const profitSign = profit >= 0 ? "+" : "−";

    const action = await showModal({
      title: `Профиль · ${profile?.nickname || "Игрок"}`,
      bodyHtml: `
        <div style="display:flex; flex-direction:column; gap:10px;">
          <div class="wallet-cards" style="grid-template-columns:1fr 1fr;">
            <div class="wallet-card"><span class="wallet-card__label">Telegram ID</span><span class="wallet-card__amount" style="font-size:13px;">${tgId}</span></div>
            <div class="wallet-card"><span class="wallet-card__label">С нами с</span><span class="wallet-card__amount" style="font-size:13px;">${joinedDate}</span></div>
          </div>
          <div class="wallet-card"><span class="wallet-card__label">Баланс</span><span class="wallet-card__amount" style="font-size:18px;">${fmt(profile?.balance ?? 0)} ★</span></div>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
            <div class="wallet-card"><span class="wallet-card__label">Сыграно раундов</span><span class="wallet-card__amount" style="font-size:15px;">${stats.played}</span></div>
            <div class="wallet-card"><span class="wallet-card__label">Побед</span><span class="wallet-card__amount" style="font-size:15px;">${stats.wins}</span></div>
            <div class="wallet-card"><span class="wallet-card__label">Винрейт</span><span class="wallet-card__amount" style="font-size:15px;">${winRate}%</span></div>
            <div class="wallet-card"><span class="wallet-card__label">Ставок сделано</span><span class="wallet-card__amount" style="font-size:15px;">${fmt(totalBets)} ★</span></div>
            <div class="wallet-card"><span class="wallet-card__label">Выиграно всего</span><span class="wallet-card__amount" style="font-size:15px; color:var(--accent-green);">+${fmt(totalWon)} ★</span></div>
            <div class="wallet-card"><span class="wallet-card__label">Проиграно всего</span><span class="wallet-card__amount" style="font-size:15px; color:var(--accent-red);">−${fmt(totalLost)} ★</span></div>
          </div>
          <div class="wallet-card" style="border-color:${profit >= 0 ? "rgba(0,230,118,0.35)" : "rgba(255,77,77,0.35)"};">
            <span class="wallet-card__label">Чистый профит</span>
            <span class="wallet-card__amount ${profitCls}" style="font-size:20px;">${profitSign}${fmt(Math.abs(profit))} ★</span>
          </div>
          <div class="wallet-cards" style="grid-template-columns:1fr 1fr;">
            <div class="wallet-card"><span class="wallet-card__label">Лучший выигрыш</span><span class="wallet-card__amount" style="font-size:14px;">${fmt(biggestWin)} ★</span></div>
            <div class="wallet-card"><span class="wallet-card__label">Любимая игра</span><span class="wallet-card__amount" style="font-size:14px;">${favorite}</span></div>
          </div>
        </div>`,
      actions: [
        { label: "Открыть кошелёк ★", value: "wallet" },
        { label: "Пригласить друга", value: "invite" },
        { label: "Закрыть", value: "" },
      ],
    });

    if (action === "wallet") switchTab("wallet");
    else if (action === "invite") shareWithFriend("Заходи в Mini Games! Сыграем дуэль 1 на 1 🎲");
  });

  document.getElementById("currency-btn")?.addEventListener("click", () => {
    haptic("selection");
    currencyMode = currencyMode === "stars" ? "usdt" : "stars";
    const lbl = document.getElementById("currency-label");
    if (lbl) lbl.textContent = currencyMode === "stars" ? "Stars" : "USDT";
    setBalance(profile?.balance ?? 0);
    showToast(`Валюта: ${currencyMode === "stars" ? "Telegram Stars ★" : "USDT"}`, "info");
  });

  document.getElementById("btn-deposit")?.addEventListener("click", async () => {
    haptic("light");
    if (guestMode) {
      const pack = await showModal({
        title: "⚠️ Демо-режим",
        bodyHtml: `<p class="card__hint" style="line-height:1.5;">Сейчас работает <b>демо-режим</b>: либо приложение открыто не из Telegram, либо сборка сделана без переменных Supabase. Зачислим <b>тестовые</b> ★:</p>`,
        actions: [
          { label: "+500 ★ (демо)", value: "500" },
          { label: "+2 500 ★ (демо)", value: "2500" },
          { label: "+10 000 ★ (демо)", value: "10000" },
          { label: "Отмена", value: "" },
        ],
      });
      const add = Number(pack);
      if (add > 0) {
        setBalance((profile?.balance ?? 0) + add);
        prependTx("Демо-пополнение", add);
        haptic("success");
        showToast(`Зачислено +${fmt(add)} ★`, "success");
      }
      return;
    }
    const method = await showModal({
      title: "Пополнение баланса",
      bodyHtml: `<p class="card__hint">Выберите способ оплаты:</p>`,
      actions: [
        { label: "★ Telegram Stars", value: "stars" },
        { label: "💎 TON", value: "ton" },
        { label: "💵 USDT", value: "usdt" },
        { label: "Отмена", value: "" },
      ],
    });
    if (!method) return;
    if (method === "stars") {
      const amt = await showModal({
        title: "★ Telegram Stars",
        bodyHtml: `<p class="card__hint">Выберите сумму:</p>`,
        actions: [
          { label: "100 ★", value: "100" },
          { label: "500 ★", value: "500" },
          { label: "2 500 ★", value: "2500" },
          { label: "Отмена", value: "" },
        ],
      });
      const v = Number(amt); if (v > 0) payments.openStarsInvoice(v);
      return;
    }
    if (method === "ton" || method === "usdt") {
      const isTon = method === "ton";
      const amt = await showModal({
        title: isTon ? "💎 TON" : "💵 USDT",
        bodyHtml: `<p class="card__hint">Выберите сумму:</p>`,
        actions: isTon
          ? [{ label: "1 TON", value: "1" }, { label: "5 TON", value: "5" }, { label: "10 TON", value: "10" }, { label: "Отмена", value: "" }]
          : [{ label: "5 USDT", value: "5" }, { label: "25 USDT", value: "25" }, { label: "100 USDT", value: "100" }, { label: "Отмена", value: "" }],
      });
      const v = Number(amt);
      if (v > 0) payments.createCryptoInvoice({ amount: v, currency: isTon ? "TON" : "USDT" });
    }
  });

  document.getElementById("btn-withdraw")?.addEventListener("click", async () => {
    haptic("light");
    const cur = Number(profile?.balance ?? 0);
    if (cur < 500) { showToast("Минимальная сумма вывода — 500 ★", "warning"); return; }
    const ok = await showModal({
      title: "Вывод средств",
      bodyHtml: `<p class="card__hint">Доступно к выводу: <strong>${fmt(cur)} ★</strong>.</p>`,
      actions: [{ label: `Вывести ${fmt(cur)} ★`, value: "yes" }, { label: "Отмена", value: "" }],
    });
    if (ok === "yes") {
      setBalance(0);
      prependTx("Заявка на вывод", -cur);
      haptic("success");
      showToast("Заявка на вывод создана", "success");
    }
  });
}

function shareWithFriend(text) {
  const url = `https://t.me/share/url?url=${encodeURIComponent(window.location.origin)}&text=${encodeURIComponent(text)}`;
  if (tg?.openTelegramLink) tg.openTelegramLink(url);
  else window.open(url, "_blank");
}

async function boot() {
  initTheme();
  wireAllButtons();
  tg?.ready();
  tg?.expand?.();
  tg?.disableVerticalSwipes?.();
  if (tg) tg.onEvent("themeChanged", applyTelegramTheme);
  applyTelegramTheme();

  const startParam = tg?.initDataUnsafe?.start_param;
  if (startParam && startParam.startsWith("lobby_")) {
    const code = startParam.replace("lobby_", "").toUpperCase();
    setTimeout(() => {
      const found = findLobby(code);
      if (found) {
        showToast(`Вход в лобби ${code}`, "success");
      } else {
        showToast(`Лобби ${code} не найдено (нужна синхронизация)`, "warning");
      }
    }, 1500);
  }

  const cached = loadCache();
  if (cached) profile = { ...profile, ...cached };
  renderLoading();

  console.info("[MiniGames] boot", {
    host: location.host,
    hasInitData: !!tg?.initData,
    initDataLen: tg?.initData?.length ?? 0,
    hasSupabaseUrl: !!SUPABASE_URL,
    hasAnonKey: !!ANON_KEY,
  });

  try {
    if (!tg?.initData) throw new Error("NO_TG_INIT_DATA");
    if (!SUPABASE_URL || !ANON_KEY) throw new Error("NO_ENV_VARS");

    await authenticate();
    const fresh = await fetchProfile();
    if (fresh) {
      guestMode = false;
      profile = fresh;
      saveCache(fresh);
      updateTopbarProfile();
      await showMenu();
    } else {
      guestMode = false;
      localStorage.removeItem(LS_KEY);
      switchTab("games");
      renderNickname();
    }
  } catch (e) {
    console.warn("[MiniGames] boot failed:", e?.message);

    if (e?.message === "NO_ENV_VARS") {
      renderError(
        "Сборка сделана без Supabase: не заданы VITE_SUPABASE_URL и VITE_SUPABASE_ANON_KEY. " +
        "Добавьте их в Environment Variables на Cloudflare (Production) и пересоберите проект."
      );
      return;
    }

    if (e?.message === "NO_TG_INIT_DATA") {
      guestMode = true;
      lobbyMode = "bets";
      const savedBal = localStorage.getItem(LS_DEMO_BAL);
      const startBal = savedBal !== null ? Number(savedBal) : 1000;
      profile = {
        id: "guest",
        nickname: tg?.initDataUnsafe?.user?.first_name || "Игрок",
        balance: startBal,
      };
      updateTopbarProfile();
      await showMenu();
      return;
    }

    renderError(e instanceof Error ? e.message : "Неизвестная ошибка.");
  }
}

boot();