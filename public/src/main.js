// Роутинг: авторизация (этап 2) → меню игр → соло-игра. Баланс — общий для всех экранов.
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/components.css";
import { createApi } from "./api.js";
import { initTheme, initTabs } from "./js/ui.js";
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
const MODULES = { dice, coin, mines, guess }; // whitelist соло-игр

const card = document.querySelector(".card");
let session = null;   // { token, telegramId } — только в памяти
let profile = null;   // { id, nickname, balance }
let currentGame = null;

const api = createApi({
  url: SUPABASE_URL, anonKey: ANON_KEY,
  getToken: () => session?.token,
  reauth: authenticate,
});

/* ---------- тема Telegram ---------- */
function applyTheme() {
  for (const [key, value] of Object.entries(tg?.themeParams ?? {})) {
    if (value) document.documentElement.style.setProperty(`--tg-theme-${key.replace(/_/g, '-')}`, value);
  }
  document.documentElement.style.colorScheme = tg?.colorScheme ?? "light";
}

/* ---------- баланс: обновляет все экраны разом (data-balance) ---------- */
function setBalance(v) {
  profile.balance = Number(v);
  document.querySelectorAll("[data-balance]").forEach((el) => (el.textContent = `★ ${fmt(v)}`));
}

/* ---------- переключение экранов (табы) ---------- */
function switchScreen(name) {
  document.querySelectorAll("[data-screen]").forEach((s) => {
    s.style.display = s.dataset.screen === name ? "flex" : "none";
  });
  document.querySelectorAll(".tab").forEach((t) => {
    t.classList.toggle("tab--active", t.dataset.tab === name);
  });
}

/* ---------- авторизация и профиль (этап 2) ---------- */
async function authenticate() {
  if (!tg?.initData) throw new Error("Откройте Mini App внутри Telegram.");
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

function saveCache(p) { localStorage.setItem(LS_KEY, JSON.stringify({ id: p.id, nickname: p.nickname })); }
function loadCache() {
  try { const p = JSON.parse(localStorage.getItem(LS_KEY)); return p?.id && p?.nickname ? p : null; }
  catch { return null; }
}

/* ---------- экраны ---------- */
function renderLoading() {
  card.innerHTML = '<h1 class="card__title">Загрузка…</h1><p class="card__hint">Проверяем сессию Telegram</p>';
}

function renderError(message) {
  card.innerHTML = '<h1 class="card__title">Не получилось</h1><p class="card__hint" id="error-text"></p>';
  document.getElementById("error-text").textContent = message;
}

function renderNickname() {
  card.innerHTML = `
    <h1 class="card__title">Придумайте ник</h1>
    <p class="card__hint">3–16 символов: латиница, цифры, подчёркивание</p>
    <input id="nickname-input" class="field" type="text" maxlength="16" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="например, player_one">
    <button id="nickname-submit" class="btn" type="button">Играть</button>
    <p class="error" id="nickname-error"></p>`;
  const input = document.getElementById("nickname-input");
  const btn = document.getElementById("nickname-submit");
  const err = document.getElementById("nickname-error");
  const submit = async () => {
    const nickname = input.value.trim();
    if (!NICK_RE.test(nickname)) { err.textContent = "Ник: 3–16 символов, A–Z, a–z, 0–9 и _."; return; }
    btn.disabled = input.disabled = true; err.textContent = "";
    try {
      profile = await createProfile(nickname);
      saveCache(profile);
      await showMenu();
    } catch (e) {
      err.textContent = e.message; btn.disabled = input.disabled = false;
    }
  };
  btn.addEventListener("click", submit);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
  input.focus();
}

async function showMenu() {
  currentGame?.destroy(); // отменяет анимации и досчитывает незавершённые раунды
  currentGame = null;
  tg?.BackButton?.hide();

  // Переключаем видимый экран на "Игры"
  switchScreen("games");

  const games = (await api.fetchGames()).filter((g) => MODULES[g.slug]);
  card.innerHTML = `
    <h1 class="card__title" id="greeting"></h1>
    <p class="card__row">Баланс: <span data-balance>★ ${fmt(profile.balance)}</span></p>
    <div class="menu">
      ${games.map((g) => `<button class="menu__item" data-slug="${g.slug}" type="button">
        <span>${g.title}</span><span class="card__hint">соло</span>
      </button>`).join("")}
    </div>`;
  document.getElementById("greeting").textContent = `Привет, ${profile.nickname}`;
  card.querySelectorAll(".menu__item").forEach((btn) =>
    btn.addEventListener("click", () => openGame(games.find((g) => g.slug === btn.dataset.slug))));
}

async function openGame(game) {
  currentGame?.destroy();
  renderLoading();
  try {
    tg?.BackButton?.show();
    currentGame = MODULES[game.slug].mount({
      root: card, game, balance: profile.balance, api, setBalance,
      onBack: () => showMenu().catch((e) => renderError(e.message)),
    });
  } catch (e) {
    renderError(e.message);
  }
}

tg?.BackButton?.onClick(() => { if (currentGame) showMenu().catch((e) => renderError(e.message)); });

/* ---------- загрузка ---------- */
async function boot() {
  // Инициализация темы и табов — после того как DOM готов
  initTheme();
  initTabs();

  tg?.ready(); tg?.expand();
  if (tg) tg.onEvent("themeChanged", applyTheme);
  applyTheme();

  if (!SUPABASE_URL || !ANON_KEY) { renderError("Не заданы VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY."); return; }

  const cached = loadCache();
  if (cached) { profile = cached; } else renderLoading();

  try {
    await authenticate();
    const fresh = await fetchProfile();
    if (fresh) {
      profile = fresh;
      saveCache(fresh);
      await showMenu();
    } else {
      localStorage.removeItem(LS_KEY);
      renderNickname();
    }
  } catch (e) {
    renderError(e instanceof Error ? e.message : "Неизвестная ошибка.");
  }
}

boot(); // без top-level await — target es2018 из этапа 1