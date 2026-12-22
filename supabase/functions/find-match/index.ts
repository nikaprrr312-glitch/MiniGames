// Матчмейкинг: атомарная постановка в очередь + поиск соперника.
// action: 'find' (по умолчанию) | 'cancel'. Идемпотентен: повторный вызов
// возвращает уже созданный матч, а не плодит сессии.
import { sql, handle, resolveProfile, HttpError, publicConfig, makeSecret, round2 } from "../_shared/util.ts";
import { broadcast, newState } from "../_shared/multi.ts";

const SLUGS = ["dice", "coin", "mines", "guess"];

Deno.serve((req) => handle(req, async () => {
  const profile = await resolveProfile(req);
  const { action = "find", slug, amount, mode = "multi" } =
    await req.json().catch(() => { throw new HttpError(400, "bad_json"); });

  if (action === "cancel") {
    await sql`delete from matchmaking_queue where user_id = ${profile.id}`;
    return { status: "cancelled" };
  }
  if (!SLUGS.includes(slug)) throw new HttpError(400, "unknown_game");
  if (!["multi", "duo"].includes(mode)) throw new HttpError(400, "bad_mode");
  if (mode === "duo" && slug !== "mines") throw new HttpError(400, "duo_only_mines");

  const [game] = await sql`select id, config from games where slug = ${slug} and is_enabled limit 1`;
  if (!game) throw new HttpError(404, "game_disabled");
  const cfg = publicConfig(slug, game.config);
  const bet = Number(amount);
  if (!Number.isInteger(bet) || bet < cfg.min_bet || bet > cfg.max_bet) throw new HttpError(400, "bet_out_of_range");

  const out = await sql.begin(async (tx) => {
    // Уже в активном матче? Возвращаем его (повторный poll не создаёт дублей)
    const [active] = await tx`
      select s.id, s.result from game_sessions s
      where s.status = 'active' and s.mode in ('multi','duo')
        and (s.player1_id = ${profile.id} or s.player2_id = ${profile.id})
      limit 1`;
    if (active) return { status: "matched", session_id: active.id, state: active.result };

    // Предварительная проверка баланса БЕЗ блокировки
    const [me] = await tx`select balance::float8 as balance from profiles where id = ${profile.id}`;
    if (me.balance < bet) throw new HttpError(400, "insufficient_balance");

    // Ищем первого в очереди с той же игрой/режимом/ставкой.
    const [opp] = await tx`
      select q.user_id, p.nickname, p.balance::float8 as balance
      from matchmaking_queue q join profiles p on p.id = q.user_id
      where q.game_id = ${game.id} and q.mode = ${mode} and q.bet_amount = ${bet}
        and q.user_id <> ${profile.id}
        and q.created_at > now() - interval '60 seconds'
      order by q.created_at
      limit 1
      for update of q skip locked`;

    if (opp) {
      // Блокируем ОБА профиля в стабильном порядке (по id) — без deadlock и double-spend
      const locked = await tx`
        select id, balance::float8 as balance from profiles
        where id = any(${[profile.id, opp.user_id]}) order by id for update`;
      const balances = Object.fromEntries(locked.map((r: any) => [r.id, r.balance]));

      if (balances[profile.id] < bet) throw new HttpError(400, "insufficient_balance");
      if (balances[opp.user_id] >= bet) {
        await tx`delete from matchmaking_queue where user_id = any(${[profile.id, opp.user_id]})`;

        const state = newState(slug, opp.user_id, profile.id);
        const [s] = await tx`
          insert into game_sessions (game_id, mode, status, player1_id, player2_id, bet_amount, bet_currency, result)
          values (${game.id}, ${mode}, 'active', ${opp.user_id}, ${profile.id}, ${bet}, 'stars', ${JSON.stringify(state)}::jsonb)
          returning id`;

        const odds = slug === "mines" ? 1 : round2(2 * (1 - cfg.commission));
        for (const uid of [opp.user_id, profile.id]) {
          await tx`insert into bets (session_id, user_id, amount, currency, odds, status)
                   values (${s.id}, ${uid}, ${bet}, 'stars', ${odds}, 'pending')`;
          await tx`insert into transactions (user_id, type, amount, currency, status, session_id, processed_at)
                   values (${uid}, 'bet', ${-bet}, 'stars', 'completed', ${s.id}, now())`;
          await tx`update profiles set balance = balance - ${bet} where id = ${uid}`;
        }
        const secret = slug === "mines" ? makeSecret("mines", cfg.mines_count ?? 3) : {};
        await tx`insert into game_secrets (session_id, secret) values (${s.id}, ${JSON.stringify(secret)}::jsonb)`;

        return {
          status: "matched", session_id: s.id, state,
          balance: balances[profile.id] - bet,
          opponent: { id: opp.user_id, nickname: opp.nickname },
          _notify: opp.user_id,
        };
      }
      await tx`delete from matchmaking_queue where user_id = ${opp.user_id}`;
    }

    // Соперника нет — встаём в очередь
    await tx`
      insert into matchmaking_queue (user_id, game_id, mode, bet_amount)
      values (${profile.id}, ${game.id}, ${mode}, ${bet})
      on conflict (user_id) do update
        set game_id = excluded.game_id, mode = excluded.mode,
            bet_amount = excluded.bet_amount, created_at = now()`;
    return { status: "queued" };
  });

  // Пуш ожидающему сопернику — ПОСЛЕ коммита транзакции
  if ((out as any)._notify) {
    await broadcast(`user:${(out as any)._notify}`, "matched", { session_id: (out as any).session_id });
    delete (out as any)._notify;
  }
  return out;
}));