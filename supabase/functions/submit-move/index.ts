// Ходы и таймауты. Клиент шлёт действие по HTTP; сервер валидирует,
// пишет состояние и сам ретранслирует его Broadcast'ом в канал сессии.
// action: 'move' | 'timeout' | 'forfeit' | 'sweep' (sweep — только service_role/cron).
import { sql, handle, resolveProfile, HttpError } from "../_shared/util.ts";
import { broadcast, applyMove, resolveTimeout, resolveExpired, finishSession, pot, isService } from "../_shared/multi.ts";

Deno.serve((req) => handle(req, async () => {
  const body = await req.json().catch(() => { throw new HttpError(400, "bad_json"); });

  /* ---------- Cron-sweep: фиксируем все протухшие сессии ---------- */
  if (body.action === "sweep") {
    if (!isService(req)) throw new HttpError(403, "forbidden");
    const expired = await sql`
      select id from game_sessions
      where status = 'active' and mode in ('multi','duo')
        and (result->>'deadline')::bigint < ${Date.now()}
      limit 50`;
    let swept = 0;
    for (const { id } of expired) {
      const state = await resolveExpired(id);
      if (state) { await broadcast(`session:${id}`, "state", state); swept++; }
    }
    return { swept };
  }

  const profile = await resolveProfile(req);
  const { session_id, action, move } = body;
  if (!/^[0-9a-f-]{36}$/i.test(String(session_id))) throw new HttpError(400, "bad_session");

  const state = await sql.begin(async (tx) => {
    // Блокировка сессии сериализует ходы обоих игроков
    const [s] = await tx`
      select s.*, g.slug, g.config from game_sessions s join games g on g.id = s.game_id
      where s.id = ${session_id}
        and (s.player1_id = ${profile.id} or s.player2_id = ${profile.id})
      for update of s`;
    if (!s) throw new HttpError(404, "session_not_found");
    if (s.status !== "active") return s.result; // идемпотентно: матч уже завершён

    const [{ secret }] = await tx`select secret from game_secrets where session_id = ${s.id}`;

    if (action === "timeout") {
      if (Date.now() < Number(s.result.deadline)) throw new HttpError(400, "too_early");
      return await resolveTimeout(tx, s);
    }
    if (action === "forfeit") {
      if (s.mode !== "multi") throw new HttpError(400, "bad_action");
      const other = s.player1_id === profile.id ? s.player2_id : s.player1_id;
      return await finishSession(tx, s, {
        payouts: { [other]: pot(s), [profile.id]: 0 }, winner: other, reason: "forfeit",
      });
    }
    if (action !== "move") throw new HttpError(400, "bad_action");

    // Ленивая проверка дедлайна: просрочен — фиксируем таймаут вместо хода
    if (Date.now() >= Number(s.result.deadline)) return await resolveTimeout(tx, s);

    const { secret: newSecret, state } = await applyMove(tx, s, secret, profile.id, move);
    await tx`update game_secrets set secret = ${JSON.stringify(newSecret)}::jsonb where session_id = ${s.id}`;
    return state;
  });

  // Broadcast только после коммита — клиенты не увидят «грязное» состояние
  await broadcast(`session:${session_id}`, "state", state);
  return { state };
}));