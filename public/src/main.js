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
import { fmt } from "./games/solo/shared.js";
import * as dice from "./games/solo/dice.js";
import * as coin from "./games/solo/coin.js";
import * as mines from "./games/solo/mines.js";
import * as guess from "./games/solo/guess.js";
import * as arcade from "./games/solo/arcade.js";

const tg = window.Telegram?.WebApp;
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const LS_KEY = "game_profile";
const LS_DEMO_BAL = "demo_stars_balance";
const NICK_RE = /^[A-Za-z0-9_]{3,16}$/;

const MODULES = {
  dice,
  coin,
  mines,
  guess,
  crash: arcade,
  wheel: arcade,
  plinko: arcade,
  hilo: arcade,
  roulette: arcade,
  safe: arcade,
  tower: arcade,
  rps: arcade,
  penalty: arcade,
  jackpot: arcade,
  blackjack: arcade,
  thimbles: arcade,
};

const ALL_GAMES = [
  { slug: "dice",      title: "Кости",                 icon: "🎲", odds: "1,90×",   chance: "50 %",   modes: ["solo", "duo", "multi"], serverNative: true },
  { slug: "coin",      title: "Монетка",               icon: "🪙", odds: "1,90×",   chance: "50 %",   modes: ["solo", "duo"],          serverNative: true },
  { slug: "mines",     title: "Мины 5×5",              icon: "💣", odds: "до 24×",  chance: "88 %",   modes: ["solo", "duo"],          serverNative: true },
  { slug: "guess",     title: "Угадай 1–100",          icon: "🎯", odds: "95,0×",   chance: "1 %",    modes: ["solo", "multi"],        serverNative: true },
  { slug: "crash",     title: "Crash Ракета",          icon: "🚀", odds: "до 10×",  chance: "Динамика", modes: ["solo", "duo", "multi"], serverNative: false },
  { slug: "wheel",     title: "Колесо",                icon: "🎡", odds: "до 5,0×", chance: "50 %",   modes: ["solo", "multi"],        serverNative: false },
  { slug: "plinko",    title: "Plinko",                icon: "⚪", odds: "до 5,0×", chance: "Каскад", modes: ["solo", "duo"],          serverNative: false },
  { slug: "hilo",      title: "Больше/Меньше",         icon: "🃏", odds: "1,90×",   chance: "50 %",   modes: ["solo", "duo"],          serverNative: false },
  { slug: "roulette",  title: "Рулетка",               icon: "🎰", odds: "1,90×",   chance: "50 %",   modes: ["solo", "multi"],        serverNative: false },
  { slug: "safe",      title: "Взлом сейфа",           icon: "🔐", odds: "3,80×",   chance: "25 %",   modes: ["solo", "duo", "multi"], serverNative: false },
  { slug: "tower",     title: "Башня",                 icon: "🧗", odds: "до 15×",  chance: "50 %",   modes: ["solo", "duo"],          serverNative: false },
  { slug: "rps",       title: "Камень-Ножницы-Бумага", icon: "✊", odds: "1,90×",   chance: "33 %",   modes: ["solo", "duo", "multi"], serverNative: false },
  { slug: "penalty",   title: "Пенальти",              icon: "⚽", odds: "1,90×",   chance: "83 %",   modes: ["solo", "duo"],          serverNative: false },
  { slug: "jackpot",   title: "Джекпот ×100",          icon: "💰", odds: "до 100×", chance: "Редко",  modes: ["solo", "multi"],        serverNative: false },
  { slug: "blackjack", title: "Блэкджек 21",           icon: "🃑", odds: "1,90×",   chance: "~45 %",  modes: ["solo", "duo"],          serverNative: false },
  { slug: "thimbles",  title: "Напёрстки",             icon: "🥤", odds: "2,80×",   chance: "33 %",   modes: ["solo", "duo"],          serverNative: false },
];

const card = document.getElementById("app-card") || document.querySelector(".card");

let session = null;
let profile = { id: "guest", nickname: "Игрок", balance: 1000 };
let currentGame = null;
let lastShownBalance = 0;
let lobbyMode = "bets";
let formatFilter = "solo";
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

/* ─── Синхронизация баланса с Supabase для arcade-игр ───────────────── */
async function patchBalanceToServer(nextBalance) {
  if (guestMode || !session?.token) return;
  try {
    await pgrest(`?telegram_id=eq.${session.telegramId}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ balance: Math.max(0, Math.round(Number(nextBalance) || 0)) }),
    });
  } catch (e) {
    console.warn("[balance sync] failed:", e);
  }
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
        return {
          balance: cur + s.amount,
          finished: true,
          win: false,
          payout: 0,
          result: { opened: s.opened, mines: s.mines },
        };
      }

      if (action === "cashout") {
        localBetSessions.delete(sid);
        const mult = calcMinesMult(s.opened.length);
        const payout = Math.round(s.amount * mult);
        recordRound(true, payout, "Мины 5×5");
        return {
          balance: cur + payout,
          finished: true,
          win: true,
          multiplier: mult,
          payout,
          result: { opened: s.opened, mines: s.mines },
        };
      }

      if (action === "open") {
        const cell = extra.cell;
        if (s.mines.includes(cell)) {
          localBetSessions.delete(sid);
          recordRound(false, 0, "Мины 5×5");
          return {
            balance: cur,
            finished: true,
            win: false,
            multiplier: 0,
            payout: 0,
            result: { opened: s.opened, mines: s.mines },
          };
        }
        s.opened.push(cell);
        return {
          balance: cur,
          finished: false,
          opened: s.opened,
          multiplier: calcMinesMult(s.opened.length),
        };
      }
    }

    throw new Error("Неизвестная игра");
  },
};

/* ─── Платежи (Telegram Stars + TON/USDT) ───────────────────────────── */
const payments = setupPayments({
  tg,
  supabaseUrl: SUPABASE_URL,
  anonKey: ANON_KEY,
  getToken: () => session?.token,
  onBalanceUpdate: (balance) => {
    setBalance(balance);
    patchBalanceToServer(balance);
  },
  prependTx: (label, delta) => prependTx(label, delta),
  showToast,
  haptic,
  formatBalanceText,
});

function calcMinesMult(openedCount) {
  let prob = 1;
  for (let i = 0; i < openedCount; i++) prob *= (22 - i) / (25 - i);
  return Number((0.95 / prob).toFixed(2));
}

function recordRound(win, payout, title) {
  stats.played += 1;
  if (win) {
    stats.wins += 1;
    if (payout > 0) prependTx(`Победа · ${title}`, payout);
  }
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
      .map(
        (a, i) =>
          `<button class="btn ${i === actions.length - 1 && actions.length > 1 ? "btn--secondary" : ""}" data-val="${a.value}" type="button">${a.label}</button>`
      )
      .join("");

    root.innerHTML = `
      <div class="sheet-backdrop">
        <div class="sheet">
          <h3 class="card__title">${title}</h3>
          <div>${bodyHtml}</div>
          <div style="display:flex; flex-direction:column; gap:8px;">${btnsHtml}</div>
        </div>
      </div>`;

    const close = (val) => {
      root.innerHTML = "";
      resolve(val);
    };

    root.querySelector(".sheet-backdrop")?.addEventListener("click", (e) => {
      if (e.target.classList.contains("sheet-backdrop")) close("");
    });

    root.querySelectorAll("[data-val]").forEach((btn) => {
      btn.addEventListener("click", () => {
        haptic("light");
        close(btn.dataset.val);
      });
    });
  });
}

function applyTelegramTheme() {
  for (const [key, value] of Object.entries(tg?.themeParams ?? {})) {
    if (value) {
      document.documentElement.style.setProperty(`--tg-theme-${key.replace(/_/g, "-")}`, value);
    }
  }
}

function formatBalanceText(v) {
  const num = Number(v) || 0;
  if (currencyMode === "usdt") {
    return `${(num * 0.013).toLocaleString("ru-RU", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })} USDT`;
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
  if (nickEl) nickEl.textContent = name;

  if (avatarEl) {
    if (tgUser?.photo_url) {
      avatarEl.innerHTML = `<img src="${tgUser.photo_url}" alt="">`;
    } else {
      avatarEl.textContent = name.slice(0, 1).toUpperCase();
    }
  }
}

function switchTab(targetTab) {
  if (currentGame && targetTab !== "games") {
    currentGame.destroy?.();
    currentGame = null;
    tg?.BackButton?.hide();
    card.dataset.needMenu = "1";
  }

  document.querySelectorAll(".tab").forEach((t) => {
    t.classList.toggle("is-active", t.dataset.tab === targetTab);
  });

  document.querySelectorAll(".panel").forEach((p) => {
    p.classList.toggle("is-active", p.dataset.panel === targetTab);
  });

  if (targetTab === "games" && card.dataset.needMenu === "1") {
    delete card.dataset.needMenu;
    showMenu().catch((e) => renderError(e.message));
  }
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
  if (res.status === 401 && !retried) {
    await authenticate();
    return pgrest(query, init, true);
  }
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

function saveCache(p) {
  localStorage.setItem(LS_KEY, JSON.stringify({ id: p.id, nickname: p.nickname }));
}

function loadCache() {
  try {
    const p = JSON.parse(localStorage.getItem(LS_KEY));
    return p?.id && p?.nickname ? p : null;
  } catch {
    return null;
  }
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
  document.getElementById("retry-btn")?.addEventListener("click", () => {
    haptic("light");
    boot();
  });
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
      haptic("warning");
      return;
    }
    btn.disabled = input.disabled = true;
    err.textContent = "";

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
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") submit();
  });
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
      list.forEach((g) => {
        serverGamesMap[g.slug] = g;
      });
    } catch {}
  }

  const isFree = lobbyMode === "free";
  const filteredGames = ALL_GAMES.filter((g) => g.modes.includes(formatFilter));
  const formatLabels = {
    solo: "1 игрок",
    duo: "1 на 1 с другом",
    multi: "3–8 игроков",
  };

  const tilesHtml = filteredGames
    .map((g) => {
      const badge = isFree ? "Free" : g.odds;
      const sub = isFree ? formatLabels[formatFilter] : `Шанс ${g.chance}`;

      return `
        <button class="game-tile" data-slug="${g.slug}" type="button">
          <div class="game-tile__top">
            <span class="game-tile__name">${g.icon} ${g.title}</span>
            <span class="game-tile__odds">${badge}</span>
          </div>
          <span class="game-tile__chance">${sub}</span>
        </button>`;
    })
    .join("");

  card.innerHTML = `
    <div class="card">
      <div>
        <h1 class="card__title" id="greeting">Привет!</h1>
        <p class="card__hint" style="margin-top:4px;">
          ${isFree ? "Игра на интерес без списания баланса" : "Все игры со ставками в ★"}
        </p>
      </div>

      <div class="mode-switch">
        <button class="mode-switch__btn ${!isFree ? "is-active" : ""}" data-mode="bets" type="button">★ На ставки</button>
        <button class="mode-switch__btn ${isFree ? "is-active" : ""}" data-mode="free" type="button">🎮 Без ставок</button>
      </div>

      <div class="filter-row">
        <button class="filter-pill ${formatFilter === "solo" ? "is-active" : ""}" data-fmt="solo" type="button">Соло</button>
        <button class="filter-pill ${formatFilter === "duo" ? "is-active" : ""}" data-fmt="duo" type="button">Дуо</button>
        <button class="filter-pill ${formatFilter === "multi" ? "is-active" : ""}" data-fmt="multi" type="button">Мульти (3–8)</button>
      </div>

      <div class="games-grid">
        ${tilesHtml}
      </div>
    </div>`;

  document.getElementById("greeting").textContent = `Привет, ${profile.nickname}`;
  setBalance(profile.balance);

  card.querySelectorAll(".mode-switch__btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (lobbyMode === btn.dataset.mode) return;
      haptic("selection");
      lobbyMode = btn.dataset.mode;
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
    tile.addEventListener("click", () => {
      haptic("light");
      const meta = ALL_GAMES.find((x) => x.slug === tile.dataset.slug);
      if (!meta) return;

      const srv = serverGamesMap[meta.slug] || {
        slug: meta.slug,
        title: meta.title,
        config: { min_bet: 10, max_bet: 5000, commission: 0.05 },
      };

      const gameObj = { ...srv, title: meta.title };
      openGame(gameObj, isFree);
    });
  });
}

async function openGame(game, freePlay = false) {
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
      root: card,
      game,
      balance: profile.balance,
      api,
      setBalance,
      freePlay,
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
    btn.addEventListener("click", () => {
      haptic("selection");
      switchTab(btn.dataset.tab);
    });
  });

  document.getElementById("btn-profile")?.addEventListener("click", async () => {
    haptic("light");
    const tgId = session?.telegramId || tg?.initDataUnsafe?.user?.id || "Демо-режим";
    const winRate = stats.played ? Math.round((stats.wins / stats.played) * 100) : 0;

    const action = await showModal({
      title: `Профиль · ${profile?.nickname || "Игрок"}`,
      bodyHtml: `
        <div class="profile-sheet-grid">
          <div class="wallet-card">
            <span class="wallet-card__label">Telegram ID</span>
            <span class="wallet-card__amount" style="font-size:14px;">${tgId}</span>
          </div>
          <div class="wallet-card">
            <span class="wallet-card__label">Баланс</span>
            <span class="wallet-card__amount" style="font-size:14px;">${fmt(profile?.balance ?? 0)} ★</span>
          </div>
          <div class="wallet-card">
            <span class="wallet-card__label">Сыграно</span>
            <span class="wallet-card__amount" style="font-size:14px;">${stats.played}</span>
          </div>
          <div class="wallet-card">
            <span class="wallet-card__label">Винрейт</span>
            <span class="wallet-card__amount" style="font-size:14px;">${winRate}%</span>
          </div>
        </div>`,
      actions: [
        { label: "Открыть кошелёк ★", value: "wallet" },
        { label: "Пригласить друга", value: "invite" },
        { label: "Закрыть", value: "" },
      ],
    });

    if (action === "wallet") {
      switchTab("wallet");
    } else if (action === "invite") {
      shareWithFriend("Заходи в Mini Games! Сыграем дуэль 1 на 1 🎲");
    }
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
        title: "Пополнение (демо-режим)",
        bodyHtml: `<p class="card__hint">Вне Telegram реальная оплата недоступна. Зачислим тестовые ★:</p>`,
        actions: [
          { label: "+500 ★", value: "500" },
          { label: "+2 500 ★", value: "2500" },
          { label: "+10 000 ★", value: "10000" },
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
        bodyHtml: `<p class="card__hint">Выберите сумму пополнения в звёздах:</p>`,
        actions: [
          { label: "100 ★", value: "100" },
          { label: "500 ★", value: "500" },
          { label: "2 500 ★", value: "2500" },
          { label: "Отмена", value: "" },
        ],
      });
      const value = Number(amt);
      if (value > 0) payments.openStarsInvoice(value);
      return;
    }

    if (method === "ton" || method === "usdt") {
      const isTon = method === "ton";
      const amt = await showModal({
        title: isTon ? "💎 TON" : "💵 USDT",
        bodyHtml: `<p class="card__hint">Выберите сумму пополнения в ${isTon ? "TON" : "USDT"}:</p>`,
        actions: isTon
          ? [
              { label: "1 TON", value: "1" },
              { label: "5 TON", value: "5" },
              { label: "10 TON", value: "10" },
              { label: "Отмена", value: "" },
            ]
          : [
              { label: "5 USDT", value: "5" },
              { label: "25 USDT", value: "25" },
              { label: "100 USDT", value: "100" },
              { label: "Отмена", value: "" },
            ],
      });
      const value = Number(amt);
      if (value > 0) {
        payments.createCryptoInvoice({ amount: value, currency: isTon ? "TON" : "USDT" });
      }
    }
  });

  document.getElementById("btn-withdraw")?.addEventListener("click", async () => {
    haptic("light");
    const cur = Number(profile?.balance ?? 0);
    if (cur < 500) {
      showToast("Минимальная сумма вывода — 500 ★", "warning");
      return;
    }

    const ok = await showModal({
      title: "Вывод средств",
      bodyHtml: `<p class="card__hint">Доступно к выводу: <strong>${fmt(cur)} ★</strong>.</p>`,
      actions: [
        { label: `Вывести ${fmt(cur)} ★`, value: "yes" },
        { label: "Отмена", value: "" },
      ],
    });

    if (ok === "yes") {
      setBalance(0);
      prependTx("Заявка на вывод", -cur);
      haptic("success");
      showToast("Заявка на вывод создана", "success");
    }
  });

  document.getElementById("btn-create-duel")?.addEventListener("click", async () => {
    haptic("light");
    const mode = await showModal({
      title: "Новая дуэль с другом",
      bodyHtml: `<p class="card__hint">Выберите формат дуэли:</p>`,
      actions: [
        { label: "Бесплатная дуэль · Пригласить", value: "free" },
        { label: "Дуэль на 250 ★ · Пригласить", value: "bet250" },
        { label: "Отмена", value: "" },
      ],
    });

    if (!mode) return;

    if (mode === "bet250") {
      if ((profile?.balance ?? 0) < 250) {
        showToast("Недостаточно ★ для ставки 250 ★", "warning");
        return;
      }
      setBalance(profile.balance - 250);
      prependTx("Создание дуэли", -250);
    }

    shareWithFriend(
      mode === "bet250"
        ? "Вызываю тебя на дуэль в Mini Games на 250 ★! 🎲🔥"
        : "Го сыграем 1 на 1 в Mini Games без ставок! 🎮"
    );
  });

  document.getElementById("duel-list")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-accept-duel]");
    if (!btn) return;
    const item = btn.closest(".duel-item");
    if (!item) return;

    const bet = Number(item.dataset.bet || 500);
    const opponent = item.dataset.user || "Соперник";
    const cur = Number(profile?.balance ?? 0);

    if (cur < bet) {
      haptic("warning");
      showToast(`Нужно ${fmt(bet)} ★. Пополните баланс в Кошельке`, "warning");
      return;
    }

    haptic("medium");
    btn.disabled = true;
    btn.textContent = "Играем…";
    setBalance(cur - bet);

    await new Promise((r) => setTimeout(r, 700));
    const win = Math.random() < 0.52;
    const payout = win ? Math.round(bet * 1.95) : 0;

    if (win) {
      setBalance((profile?.balance ?? 0) + payout);
      prependTx(`Победа в дуэли · ${opponent}`, payout);
      haptic("success");
      showToast(`Победа над ${opponent}! +${fmt(payout)} ★`, "success");
    } else {
      prependTx(`Дуэль · ${opponent}`, -bet);
      haptic("error");
      showToast(`${opponent} оказался удачливее (−${fmt(bet)} ★)`, "error");
    }

    item.remove();
  });
}

function shareWithFriend(text) {
  const url = `https://t.me/share/url?url=${encodeURIComponent(window.location.origin)}&text=${encodeURIComponent(text)}`;
  if (tg?.openTelegramLink) {
    tg.openTelegramLink(url);
  } else {
    window.open(url, "_blank");
  }
}

async function boot() {
  initTheme();
  wireAllButtons();

  tg?.ready();
  tg?.expand?.();
  tg?.disableVerticalSwipes?.();

  if (tg) tg.onEvent("themeChanged", applyTelegramTheme);
  applyTelegramTheme();

  const cached = loadCache();
  if (cached) profile = { ...profile, ...cached };
  renderLoading();

  try {
    if (!SUPABASE_URL || !ANON_KEY) throw new Error("NO_TG_INIT_DATA");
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