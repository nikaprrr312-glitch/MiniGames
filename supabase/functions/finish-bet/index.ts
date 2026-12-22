// Завершение: сервер сам вычисляет исход из секрета + зафиксированного выбора.
// Клиент НЕ передаёт «я выиграл» — только действие (play / open / cashout / cancel).
import {
  sql, handle, resolveProfile, HttpError, round2, minesMultiplier, fixedOdds, publicConfig,
} from "../_shared/util.ts";

Deno.serve((req) => handle(req, async () => {
  const profile = await resolveProfile(req);
  const { session_id, action, cell } = await req.json().catch(() => { throw new HttpError(400, "bad_json"); });
  if (!/^[0-9a-f-]{36}$/i.test(String(session_id))) throw new HttpError(400, "bad_session");

  return await sql.begin(async (tx) => {
    // Единый порядок блокировок (профиль → сессия) во всех функциях — без deadlock
    const [p] = await tx`select balance::float8 as balance from profiles where id = ${profile.id} for update`;
    const [s] = await tx`
      select s.id, s.status, s.result, s.bet_amount::float8 as bet_amount, g.slug, g.config
      from game_sessions s join games g on g.id = s.game_id
      where s.id = ${session_id} and s.player1_id = ${profile.id} and s.mode = 'solo'
      for update of s`;
    if (!s) throw new HttpError(404, "session_not_found");
    if (s.status !== "active") throw new HttpError(409, "already_finished"); // защита от двойного клика

    const [bet] = await tx`select id, odds::float8 as odds from bets where session_id = ${s.id} for update`;
    const [{ secret }] = await tx`select secret from game_secrets where session_id = ${s.id}`;
    const cfg = publicConfig(s.slug, s.config);
    const amount = s.bet_amount;
    const pick = s.result?.pick;
    let opened: number[] = s.result?.opened ?? [];

    let win = false, multiplier = 1, reveal: Record<string, unknown> = {};

    if (s.slug === "mines") {
      const mines: number[] = secret.mines as number[];

      if (action === "open") {
        if (!Number.isInteger(cell) || cell < 0 || cell > 24 || opened.includes(cell)) {
          throw new HttpError(400, "bad_cell");
        }
        if (mines.includes(cell)) {
          win = false; multiplier = 0; reveal = { mines, hit: cell }; // взрыв — ставка сгорела
        } else {
          opened = [...opened, cell];
          multiplier = minesMultiplier(opened.length, mines.length, cfg.commission);
          if (opened.length < 25 - mines.length) {
            // Промежуточное открытие: сессия остаётся active, множитель растёт
            await tx`update game_sessions set result = ${JSON.stringify({ pick, opened, multiplier })}::jsonb where id = ${s.id}`;
            return { finished: false, safe: true, opened, multiplier, balance: p.balance };
          }
          win = true; reveal = { mines }; // открыто всё безопасное поле — авто-выплата
        }
      } else if (action === "cashout") {
        if (!opened.length) throw new HttpError(400, "nothing_to_cashout");
        win = true;
        multiplier = minesMultiplier(opened.length, mines.length, cfg.commission);
        reveal = { mines };
      } else if (action === "cancel") {
        // Выход из игры без единого открытия — честный возврат ставки
        if (opened.length) throw new HttpError(400, "cannot_cancel");
        await tx`update game_sessions set status = 'cancelled', finished_at = now(),
                 result = ${JSON.stringify({ pick, opened: [], cancelled: true })}::jsonb where id = ${s.id}`;
        await tx`update bets set status = 'refunded' where id = ${bet.id}`;
        await tx`insert into transactions (user_id, type, amount, currency, status, session_id, processed_at)
                 values (${profile.id}, 'refund', ${amount}, 'stars', 'completed', ${s.id}, now())`;
        const [np] = await tx`update profiles set balance = balance + ${amount}
                              where id = ${profile.id} returning balance::float8 as balance`;
        return { finished: true, cancelled: true, win: false, payout: 0, balance: np.balance };
      } else {
        throw new HttpError(400, "bad_action");
      }
    } else {
      if (action !== "play") throw new HttpError(400, "bad_action");
      multiplier = fixedOdds(s.slug, pick, cfg.commission);
      if (s.slug === "dice") {
        win = pick.type === "exact"
          ? secret.roll === pick.value
          : secret.roll >= pick.from && secret.roll <= pick.to;
        reveal = { roll: secret.roll };
      } else if (s.slug === "coin") {
        win = secret.flip === pick; reveal = { flip: secret.flip };
      } else if (s.slug === "guess") {
        win = secret.number === pick; reveal = { number: secret.number };
      }
    }

    const payout = win ? round2(amount * multiplier) : 0;
    const result = { pick, opened: s.slug === "mines" ? opened : undefined, ...reveal, win, payout, multiplier };

    await tx`update game_sessions set status = 'finished', finished_at = now(),
             result = ${JSON.stringify(result)}::jsonb where id = ${s.id}`;
    // При проигрыше odds не трогаем (CHECK odds > 0, а множитель взрыва = 0)
    await tx`update bets set status = ${win ? "won" : "lost"}, odds = ${win ? multiplier : bet.odds},
             payout = ${payout} where id = ${bet.id}`;

    let balance = p.balance;
    if (payout > 0) {
      await tx`insert into transactions (user_id, type, amount, currency, status, session_id, processed_at)
               values (${profile.id}, 'win', ${payout}, 'stars', 'completed', ${s.id}, now())`;
      const [np] = await tx`update profiles set balance = balance + ${payout}
                            where id = ${profile.id} returning balance::float8 as balance`;
      balance = np.balance;
    }
    return { finished: true, win, payout, multiplier, result, balance };
  });
}));