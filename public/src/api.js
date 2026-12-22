// Обёртка над Edge Functions и PostgREST. Токен — в памяти (этап 2), не в localStorage.
const ERRORS = {
  insufficient_balance: "Недостаточно Stars на балансе",
  bet_out_of_range: "Ставка вне допустимого диапазона",
  already_finished: "Сессия уже завершена",
  game_disabled: "Игра временно отключена",
  invalid_pick: "Некорректный выбор",
  bad_cell: "Клетка уже открыта",
  nothing_to_cashout: "Откройте хотя бы одну клетку",
  profile_not_found: "Профиль не найден",
};

export function createApi({ url, anonKey, getToken, reauth }) {
  async function callEdge(name, body, retried = false) {
    const res = await fetch(`${url}/functions/v1/${name}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` },
      body: JSON.stringify(body),
    });
    // JWT живёт час: один раз переаутентифицируемся по initData и повторяем
    if (res.status === 401 && !retried) {
      await reauth();
      return callEdge(name, body, true);
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(ERRORS[data.error] ?? `Ошибка сервера (${res.status})`);
    return data;
  }

  return {
    async fetchGames() {
      const res = await fetch(`${url}/rest/v1/games?select=slug,title,config&is_enabled=eq.true`, {
        headers: { apikey: anonKey, Authorization: `Bearer ${getToken()}` },
      });
      if (!res.ok) throw new Error("Не удалось загрузить список игр");
      return res.json();
    },
    placeBet: (slug, amount, pick) => callEdge("place-bet", { slug, amount, pick }),
    finishBet: (sessionId, action, extra = {}) =>
      callEdge("finish-bet", { session_id: sessionId, action, ...extra }),
  };
}