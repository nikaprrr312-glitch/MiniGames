// Управление лобби: создание, настройки, код, шаринг.
// Пока только localStorage (MVP). Позже — Supabase Realtime.

const LS_LOBBIES = "minigames_lobbies";
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // без 0/O/1/I

export function genLobbyCode(len = 6) {
  let s = "";
  for (let i = 0; i < len; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  return s;
}

export function loadLobbies() {
  try {
    return JSON.parse(localStorage.getItem(LS_LOBBIES) || "[]");
  } catch { return []; }
}

export function saveLobbies(list) {
  try { localStorage.setItem(LS_LOBBIES, JSON.stringify(list)); } catch {}
}

export function createLobby({ game, gameTitle, gameIcon, mode, bet, rounds, isPrivate }) {
  const code = genLobbyCode();
  const lobby = {
    code,
    game,
    gameTitle,
    gameIcon,
    mode,        // "duo" | "multi"
    bet: Number(bet) || 0,
    rounds: Number(rounds) || 1, // 1 | 3 | 5
    isPrivate: !!isPrivate,
    createdAt: new Date().toISOString(),
    creator: "me",
    players: 1,
    maxPlayers: mode === "duo" ? 2 : 8,
  };
  const list = loadLobbies();
  list.unshift(lobby);
  saveLobbies(list.slice(0, 20));
  return lobby;
}

export function findLobby(code) {
  const list = loadLobbies();
  return list.find((l) => l.code === code.toUpperCase()) || null;
}

export function shareLobbyLink(lobby, botUsername, miniAppName = "") {
  // Если miniAppName пустой — это Main Mini App: t.me/Bot?startapp=...
  // Если задан (например "app") — t.me/Bot/app?startapp=...
  const startParam = `lobby_${lobby.code}`;
  const base = miniAppName
    ? `https://t.me/${botUsername}/${miniAppName}`
    : `https://t.me/${botUsername}`;
  const tgLink = `${base}?startapp=${startParam}`;
  const text = `🎮 Заходи в лобби «${lobby.gameTitle}» (${lobby.mode === "duo" ? "1 на 1" : "3–8 игроков"}), ставка ${lobby.bet} ★, раундов: ${lobby.rounds}. Код: ${lobby.code}`;
  return `https://t.me/share/url?url=${encodeURIComponent(tgLink)}&text=${encodeURIComponent(text)}`;
}

export function copyToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).then(() => true).catch(() => false);
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
    return Promise.resolve(true);
  } catch { return Promise.resolve(false); }
}

export function renderLobbyCard(lobby) {
  return `
    <div class="lobby-card" data-lobby="${lobby.code}">
      <div class="lobby-card__head">
        <div>
          <div class="lobby-card__title">${lobby.gameIcon || "🎮"} ${lobby.gameTitle}</div>
          <div class="lobby-card__sub">${lobby.mode === "duo" ? "1 на 1" : "3–8 игроков"} · ${lobby.bet} ★ · раундов: ${lobby.rounds}</div>
        </div>
        <button class="btn-pill btn-pill--accept" data-copy-link="${lobby.code}" type="button">Скопировать ссылку</button>
      </div>
      <div class="lobby-card__code">
        <span class="lobby-card__code-label">Код лобби</span>
        <span class="lobby-card__code-value" data-code="${lobby.code}">${lobby.code}</span>
        <button class="btn-pill lobby-copy-btn" data-copy-code="${lobby.code}" type="button">Копировать</button>
      </div>
      <details class="lobby-card__details">
        <summary>Настройки лобби (только чтение)</summary>
        <ul class="lobby-card__list">
          <li>Игра: ${lobby.gameTitle}</li>
          <li>Режим: ${lobby.mode === "duo" ? "Дуо (1 на 1)" : "Мульти (3–8)"}</li>
          <li>Ставка: ${lobby.bet} ★</li>
          <li>Раундов: ${lobby.rounds}</li>
          <li>Приватность: ${lobby.isPrivate ? "Только по коду" : "Открытое"}</li>
          <li>Создано: ${new Date(lobby.createdAt).toLocaleString("ru-RU")}</li>
        </ul>
      </details>
    </div>
  `;
}