// Роутинг: авторизация → лобби/игры → соло-игра. Полная интеграция с новым UI.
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

const tg = window.Telegram?.WebApp;
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const LS_KEY = "game_profile";
const NICK_RE = /^[A-Za-z0-9_]{3,16}$/;
const MODULES = { dice, coin, mines, guess };

const GAME_META = {
  dice: { title: "Кости", odds: "1,98×", chance: "49 %" },
  coin: { title: "Монетка", odds: "1,95×", chance: "50 %" },
  mines: { title: "Мины", odds: "1,92×", chance: "50 %" },
  guess: { title: "Угадай", odds: "2,10×", chance: "46 %" },
};

const card = document.querySelector(".card") || document.getElementById("app-card");

let session = null;
let profile = null;
let currentGame = null;
let lastShownBalance = 0;

const api = createApi({
  url: SUPABASE_URL,
  anonKey: ANON_KEY,
  getToken: () => session?.token,
  reauth: authenticate,
});

/* ---------- Тема Telegram (не перебивает наши токены, только добавляет --tg-*) ---------- */
function applyTelegramTheme() {
  for (const [key, value] of Object.entries(tg?.themeParams ?? {})) {
    if (value) {
      document.documentElement.style.setProperty(
        `--tg-theme-${key.replace(/_/g, "-")}`,
        value
      );
    }
  }
}

/* ---------- Единый формат баланса: "12 400 ★" ---------- */
function formatStars(v) {
  return `${fmt(v)} ★`;
}

/* ---------- Плавное обновление баланса на всех экранах ---------- */
function setBalance(v) {
  const next = Number(v);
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

/* ---------- Авторизация и профиль ---------- */
async function authenticate() {
  if (!tg?.initData) throw new Error("Откройте Mini App внутри Telegram.");
  const res = await fetch(`${SUPABASE_URL}/functions/v1/auth`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ initData: tg.initData }),
  });
  if (res.status === 403) {
    throw new Error("Сессия Telegram недействительна. Перезапустите Mini App.");
  }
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
  return (await res.json())[0] ?? null;
}

async function createProfile(nickname) {
  const res = await pgrest("", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ telegram_id: session.telegramId, nickname }),
  });
  if (res.status === 409) throw new Error("Этот ник уже занят.");
  if (!res.ok) throw new Error(`Не удалось создать профиль (${res.status}).`);
  return (await res.json())[0];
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

/* ---------- Экраны внутри .card ---------- */
function renderLoading() {
  card.innerHTML = `
    <div class="card" style="align-items:center; justify-content:center; min-height:220px; text-align:center; gap:12px;">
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
  showToast(message, "error");
  haptic("error");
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

/* ---------- Лобби / выбор игры ---------- */
async function showMenu() {
  currentGame?.destroy?.();
  currentGame = null;
  tg?.BackButton?.hide();

  window.__setTabSilent?.("games");

  let games = [];
  try {
    games = (await api.fetchGames()).filter((g) => MODULES[g.slug]);
  } catch (e) {
    renderError(e instanceof Error ? e.message : "Не удалось загрузить игры.");
    return;
  }

  const tilesHtml = games
    .map((g) => {
      const meta = GAME_META[g.slug] || {};
      return `
        <button class="game-tile" data-slug="${g.slug}" type="button">
          <div class="game-tile__top">
            <span class="game-tile__name">${meta.title || g.title || g.slug}</span>
            <span class="game-tile__odds">${meta.odds || "1,95×"}</span>
          </div>
          <span class="game-tile__chance">${meta.chance || "50 %"}</span>
        </button>`;
    })
    .join("");

  card.innerHTML = `
    <div class="card">
      <div>
        <h1 class="card__title" id="greeting">Привет!</h1>
        <p class="card__hint" style="margin-top:4px;">Выберите игру и сделайте ставку</p>
      </div>
      <div class="games-grid">
        ${tilesHtml || '<p class="card__hint">Игры временно недоступны</p>'}
      </div>
    </div>`;

  document.getElementById("greeting").textContent = `Привет, ${profile.nickname}`;

  // Плавно показываем актуальный баланс в шапке
  lastShownBalance = 0;
  setBalance(profile.balance);

  card.querySelectorAll(".game-tile").forEach((tile) => {
    tile.addEventListener("click", () => {
      haptic("light");
      tile.classList.add("game-tile--selected");
      const game = games.find((g) => g.slug === tile.dataset.slug);
      if (game) openGame(game);
    });
  });
}

/* ---------- Запуск соло-игры ---------- */
async function openGame(game) {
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

/* ---------- Действия на других вкладках ---------- */
function wireStaticActions() {
  // Кнопка Пополнить
  document.getElementById("btn-deposit")?.addEventListener("click", async () => {
    haptic("light");
    const picked = await openSheet({
      title: "Пополнение баланса",
      bodyHtml: `<p class="card__hint">Выберите способ пополнения. В следующем этапе подключим Telegram Stars и TON Connect.</p>`,
      actions: [
        { label: "Telegram Stars (скоро)", value: "stars" },
        { label: "USDT / TON (скоро)", value: "ton" },
      ],
    });
    if (picked) {
      showToast("Платёжный шлюз подключим на этапе 6", "warning");
    }
  });

  // Принятие дуэли
  document.querySelectorAll("[data-accept-duel]").forEach((btn) => {
    btn.addEventListener("click", () => {
      haptic("medium");
      showToast("Дуэли подключатся на этапе 5 (Realtime)", "warning");
    });
  });

  // Переключатель валюты (визуальный отклик)
  document.getElementById("currency-btn")?.addEventListener("click", () => {
    haptic("selection");
    showToast("Баланс отображается в Stars ★", "info");
  });
}

/* ---------- Загрузка приложения ---------- */
async function boot() {
  initTheme();

  initTabs((targetTab) => {
    // Если профиль ещё не создан/не загружен — не пускаем в Дуэли/Кошелёк
    if (!profile && targetTab !== "games") {
      showToast("Сначала войдите в профиль", "warning");
      return false;
    }
    // Если идёт соло-игра и переключаемся на другую вкладку — аккуратно закрываем игру
    if (currentGame && targetTab !== "games") {
      currentGame.destroy?.();
      currentGame = null;
      tg?.BackButton?.hide();
      // при возврате на Игры покажем меню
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

  if (!SUPABASE_URL || !ANON_KEY) {
    renderError("Не заданы VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY.");
    return;
  }

  const cached = loadCache();
  if (cached) {
    profile = cached;
    renderLoading();
  } else {
    renderLoading();
  }

  try {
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
    renderError(e instanceof Error ? e.message : "Неизвестная ошибка.");
  }
}

boot();