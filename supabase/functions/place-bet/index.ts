// Ставка: проверка баланса → списание (transaction bet) → сессия → секретный исход.
// Всё в одной транзакции Postgres; строка профиля блокируется FOR UPDATE.
import {
  sql, handle, resolveProfile, HttpError, makeSecret, fixedOdds, validatePick, publicConfig,
} from "../_shared/util.ts";

const SLUGS = ["dice", "coin", "mines", "guess"];

Deno.serve((req) => handle(req, async () => {
  const profile = await resolveProfile(req);
  const { slug, amount, pick } = await req.json().catch(() => { throw new HttpError(400, "bad_json"); });
  if (!SLUGS.includes(slug)) throw new HttpError(400, "unknown_game");

  const [game] = await sql`select id, config from games where slug = ${slug} and is_enabled limit 1`;
  if (!game) throw new HttpError(404, "game_disabled");
  const cfg = publicConfig(slug, game.config);

  const bet = Number(amount);
  // Stars — целые; диапазон из admin-конфига игры
  if (!Number.isInteger(bet) || bet < cfg.min_bet || bet > cfg.max_bet) {
    throw new HttpError(400, "bet_out_of_range");
  }
  validatePick(slug, pick ?? null); // выбор фиксируется ДО броска и не может быть изменён

  return await sql.begin(async (tx) => {
    // Блокировка строки профиля: параллельные ставки не могут потратить один баланс дважды
    const [p] = await tx`select balance::float8 as balance from profiles where id = ${profile.id} for update`;
    if (p.balance < bet) throw new HttpError(400, "insufficient_balance");

    const secret = makeSecret(slug, cfg.mines_count ?? 3);
    const odds = fixedOdds(slug, pick, cfg.commission);

    const [s] = await tx`
      insert into game_sessions (game_id, mode, status, player1_id, bet_amount, bet_currency, result)
      values (${game.id}, 'solo', 'active', ${profile.id}, ${bet}, 'stars',
              ${JSON.stringify({ pick: pick ?? null })}::jsonb)
      returning id`;

    // Списание — знаковая транзакция (bet < 0), сразу completed
    await tx`
      insert into transactions (user_id, type, amount, currency, status, session_id, processed_at)
      values (${profile.id}, 'bet', ${-bet}, 'stars', 'completed', ${s.id}, now())`;

    await tx`
      insert into bets (session_id, user_id, amount, currency, odds, status)
      values (${s.id}, ${profile.id}, ${bet}, 'stars', ${odds}, 'pending')`;

    // Секрет — в таблицу без клиентского доступа
    await tx`insert into game_secrets (session_id, secret) values (${s.id}, ${JSON.stringify(secret)}::jsonb)`;

    const [np] = await tx`
      update profiles set balance = balance - ${bet}
      where id = ${profile.id} returning balance::float8 as balance`;

    return { session_id: s.id, balance: np.balance, odds, config: cfg };
  });
}));