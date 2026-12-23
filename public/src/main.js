import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/components.css";

import { createApi } from "./api.js";
import {
  initTheme,
  initTabs,
  showToast,
  openSheet,
  haptic,
  animateNumber,
  pulseElement,
} from "./js/ui.js";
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
};

const ALL_GAMES = [
  { slug: "dice", title: "Кости", icon: "🎲", odds: "1,90×", chance: "50 %", serverBet: true },
  { slug: "coin", title: "Монетка", icon: "🪙", odds: "1,90×", chance: "50 %", serverBet: true },
  { slug: "mines", title: "Мины 5×5", icon: "💣", odds: "до 24×", chance: "88 %", serverBet: true },
  { slug: "guess", title: "Угадай 1–100", icon: "🎯", odds: "95,0×", chance: "1 %", serverBet: true },
  { slug: "crash", title: "Crash Ракета", icon: "🚀", odds: "до 10×", chance: "Динамика", serverBet: false },
  { slug: "wheel", title: "Колесо", icon: "🎡", odds: "до 5,0×", chance: "50 %", serverBet: false },
  { slug: "plinko", title: "Plinko", icon: "⚪", odds: "до 5,0×", chance: "Каскад", serverBet: false },
  { slug: "hilo", title: "Больше/Меньше", icon: "🃏", odds: "1,90×", chance: "50 %", serverBet: false },
  { slug: "roulette", title: "Рулетка", icon: "🎰", odds: "1,90×", chance: "50 %", serverBet: false },
  { slug: "safe", title: "Взлом сейфа", icon: "🔐", odds: "3,80×", chance: "25 %", serverBet: false },
];

const card = document.getElementById("app-card") || document.querySelector(".card");

let session = null;
let profile = null;
let currentGame = null;
let lastShownBalance = 0;
let lobbyMode = "bets";
let serverGamesMap = {};
let guestMode = false;

const api = createApi({
  url: SUPABASE_URL,
  anonKey: ANON_KEY,
  getToken: () => session?.token,
  reauth: authenticate,
});

function applyTelegramTheme() {
  for (const [key, value] of Object.entries(tg?.themeParams ?? {})) {
    if (value) {
      document.documentElement.style.setProperty(`--tg-theme-${key.replace(/_/g, "-")}`, value);
    }
  }
}

function formatStars(v) {
  return `${fmt(v)} ★`;
}

function setBalance(v) {
  const next = Number(v) || 0;
  const prev = lastShownBalance;
  if (profile) profile.balance = next;
  lastShownBalance = next;

  document.querySelectorAll("[data-balance]").forEach((el) => {
    if (Math.abs(next - prev) >= 1) {
      animateNumber(el, prev, next, 380, (val) => formatStars(Math.round(val)));
    } else {
      el.textContent = formatStars(next);
    }
    pulseElement(el.classList.contains("topbar__value") ? el : el.closest(".wallet-card") || el);
  });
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
    <div style="display:flex; flex-direction:column; gap:12px;">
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
    <div style="display:flex; flex-direction:column; gap:12px;">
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
  window.__setTabSilent?.("games");

  if (!guestMode && !Object.keys(serverGamesMap).length) {
    try {
      const list = await api.fetchGames();
      list.forEach((g) => {
        serverGamesMap[g.slug] = g;
      });
    } catch {}
  }

  const isFree = lobbyMode === "free" || guestMode;

  const tilesHtml = ALL_GAMES.map((g) => {
    const badge = isFree ? "Free" : g.serverBet ? g.odds : "Free · Демо";
    const sub = isFree
      ? "Соло и с друзьями"
      : g.serverBet
      ? `Шанс ${g.chance}`
      : "Без списания ★";

    return `
      <button class="game-tile" data-slug="${g.slug}" type="button">
        <div class="game-tile__top">
          <span class="game-tile__name">${g.icon} ${g.title}</span>
          <span class="game-tile__odds">${badge}</span>
        </div>
        <span class="game-tile__chance">${sub}</span>
      </button>`;
  }).join("");

  card.innerHTML = `
    <div style="display:flex; flex-direction:column; gap:14px;">
      <div>
        <h1 class="card__title" id="greeting">Привет!</h1>
        <p class="card__hint" style="margin-top:4px;">
          ${isFree ? "10 игр на интерес и с друзьями без ставок" : "10 мини-игр · выберите игру"}
        </p>
      </div>

      <div class="mode-switch">
        <button class="mode-switch__btn ${!isFree ? "is-active" : ""}" data-mode="bets" type="button">★ На ставки</button>
        <button class="mode-switch__btn ${isFree ? "is-active" : ""}" data-mode="free" type="button">🎮 Без ставок</button>
      </div>

      <div class="games-grid">
        ${tilesHtml}
      </div>
    </div>`;

  document.getElementById("greeting").textContent = `Привет, ${profile.nickname}`;
  lastShownBalance = 0;
  setBalance(profile.balance);

  card.querySelectorAll(".mode-switch__btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (guestMode && btn.dataset.mode === "bets") {
        showToast("Откройте бота в Telegram для игры на ставки", "warning");
        return;
      }
      if (lobbyMode === btn.dataset.mode) return;
      haptic("selection");
      lobbyMode = btn.dataset.mode;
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
        config: {},
      };
      const gameObj = { ...srv, title: meta.title };
      const runFree = isFree || !meta.serverBet;
      openGame(gameObj, runFree);
    });
  });
}

async function openGame(game, freePlay = false) {
  currentGame?.destroy?.();
  renderLoading();
  try {
    tg?.BackButton?.show();
    currentGame = MODULES[game.slug].mount({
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

function wireStaticActions() {
  document.getElementById("btn-deposit")?.addEventListener("click", async () => {
    haptic("light");
    const picked = await openSheet({
      title: "Пополнение баланса",
      bodyHtml: `<p class="card__hint">Выберите способ пополнения. Telegram Stars и TON Connect подключаются через payments.js.</p>`,
      actions: [
        { label: "Telegram Stars", value: "stars" },
        { label: "USDT / TON", value: "ton" },
      ],
    });
    if (picked) showToast("Выберите пакет пополнения", "info");
  });

  document.querySelectorAll("[data-accept-duel]").forEach((btn) => {
    btn.addEventListener("click", () => {
      haptic("medium");
      showToast("Перейдите во вкладку «Без ставок» для быстрой игры с другом", "info");
    });
  });

  document.getElementById("currency-btn")?.addEventListener("click", () => {
    haptic("selection");
    showToast("Баланс отображается в Stars ★", "info");
  });
}

async function boot() {
  initTheme();
  initTabs((targetTab) => {
    if (!profile && targetTab !== "games") {
      showToast("Сначала войдите в профиль", "warning");
      return false;
    }
    if (currentGame && targetTab !== "games") {
      currentGame.destroy?.();
      currentGame = null;
      tg?.BackButton?.hide();
      card.dataset.needMenu = "1";
    }
    if (targetTab === "games" && card.dataset.needMenu === "1" && profile) {
      delete card.dataset.needMenu;
      showMenu().catch((e) => renderError(e.message));
    }
    return true;
  });

  wireStaticActions();
  tg?.ready();
  tg?.expand?.();
  if (tg) tg.onEvent("themeChanged", applyTelegramTheme);
  applyTelegramTheme();

  const cached = loadCache();
  if (cached) profile = cached;
  renderLoading();

  try {
    if (!SUPABASE_URL || !ANON_KEY) throw new Error("NO_TG_INIT_DATA");
    await authenticate();
    const fresh = await fetchProfile();
    if (fresh) {
      profile = fresh;
      saveCache(fresh);
      await showMenu();
    } else {
      profile = null;
      localStorage.removeItem(LS_KEY);
      window.__setTabSilent?.("games");
      renderNickname();
    }
  } catch (e) {
    if (e?.message === "NO_TG_INIT_DATA") {
      guestMode = true;
      lobbyMode = "free";
      profile = {
        id: "guest",
        nickname: tg?.initDataUnsafe?.user?.first_name || "Игрок",
        balance: 0,
      };
      await showMenu();
      return;
    }
    renderError(e instanceof Error ? e.message : "Неизвестная ошибка.");
  }
}

boot();