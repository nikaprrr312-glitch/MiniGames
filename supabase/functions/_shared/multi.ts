// Общая логика мультиплеера: серверный broadcast, ходы, выплаты, таймауты.
// Все денежные изменения — внутри транзакции вызывающей функции (tx).
import { sql, HttpError, round2, minesMultiplier, randInt } from "./util.ts";
import { timingSafeEqual } from "node:crypto";

export const TURN_SECONDS = 30; // N секунд на ход по ТЗ

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

// Серверный Broadcast в приватный канал через REST (WebSocket серверу не нужен).
export async function broadcast(topic: string, event: string, payload: unknown): Promise<void> {
  const res = await fetch(`${SUPABASE_URL}/realtime/v1/api/broadcast`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
    body: JSON.stringify({ messages: [{ topic, event, payload, private: true }] }),
  });
  if (!res.ok) console.error("broadcast failed:", res.status, await res.text());
}

// Проверка service_role (cron-sweep) — константное время сравнения.
export function isService(req: Request): boolean {
  const a = new TextEncoder().encode(req.headers.get("authorization") ?? "");
  const b = new TextEncoder().encode(`Bearer ${SERVICE_KEY}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Начальное публичное состояние.
export function newState(slug: string, p1: string, p2: string) {
  return {
    phase: "playing",
    turn: slug === "mines" ? p1 : null,
    deadline: Date.now() + TURN_SECONDS * 1000,
    opened: [] as number[],
    moved: [] as string[],
  };
}

// Завершение сессии: выплаты, ставки, транзакции, балансы — атомарно.
export async function finishSession(
  tx: any, s: any,
  opts: { payouts: Record<string, number>; winner?: string | null; refund?: boolean; reason: string; reveal?: Record<string, unknown> },
) {
  const players = [s.player1_id, s.player2_id];
  await tx`select id from profiles where id = any(${players}) order by id for update`;

  for (const uid of players) {
    const pay = opts.payouts[uid] ?? 0;
    const status = opts.refund ? "refunded" : pay > 0 ? "won" : "lost";
    await tx`update bets set status = ${status}, payout = ${pay}
             where session_id = ${s.id} and user_id = ${uid}`;
    if (pay > 0) {
      await tx`insert into transactions (user_id, type, amount, currency, status, session_id, processed_at)
               values (${uid}, ${opts.refund ? "refund" : "win"}, ${pay}, 'stars', 'completed', ${s.id}, now())`;
      await tx`update profiles set balance = balance + ${pay} where id = ${uid}`;
    }
  }

  const state = {
    ...s.result, phase: "finished", reason: opts.reason,
    winner: opts.winner ?? null, payouts: opts.payouts, ...opts.reveal,
  };
  await tx`update game_sessions
           set status = ${opts.refund ? "cancelled" : "finished"}, finished_at = now(),
               result = ${JSON.stringify(state)}::jsonb

// Таймаут: в multi виновный проигрывает; в duo (кооператив) — возврат обоим.
export async function resolveTimeout(tx: any, s: any) {
  const [p1, p2] = [s.player1_id, s.player2_id];
  const bet = Number(s.bet_amount);

  if (s.mode === "duo") {
    return await finishSession(tx, s, { payouts: { [p1]: bet, [p2]: bet }, refund: true, reason: "timeout" });
  }
  if (s.slug === "mines") {
    const loser = s.result.turn;
    const winner = loser === p1 ? p2 : p1;
    return await finishSession(tx, s, { payouts: { [winner]: pot(s), [loser]: 0 }, winner, reason: "timeout" });
  }
  const moved: string[] = s.result.moved ?? [];
  if (moved.length === 1) {
    const winner = moved[0];
    const loser = winner === p1 ? p2 : p1;
    return await finishSession(tx, s, { payouts: { [winner]: pot(s), [loser]: 0 }, winner, reason: "timeout" });
  }
  return await finishSession(tx, s, { payouts: { [p1]: bet, [p2]: bet }, refund: true, reason: "timeout" });
}

// Применение хода. Возвращает обновлённые секрет и публичное состояние.
export async function applyMove(tx: any, s: any, secret: any, uid: string, move: any) {
  const [p1, p2] = [s.player1_id, s.player2_id];
  const other = uid === p1 ? p2 : p1;
  const bet = Number(s.bet_amount);
  const commission = Number(s.config?.commission ?? 0.05);
  const state = { ...s.result };

  /* ---------- МИНЫ ---------- */
  if (s.slug === "mines") {
    if (state.turn !== uid) throw new HttpError(409, "not_your_turn");
    const mines: number[] = secret.mines;

    if (move?.type === "cashout") {
      if (s.mode !== "duo" || !state.opened.length) throw new HttpError(400, "bad_move");
      const mult = minesMultiplier(state.opened.length, mines.length, commission);
      const pay = round2(bet * mult);
      const fin = await finishSession(tx, s, { payouts: { [p1]: pay, [p2]: pay }, reason: "cashout", reveal: { mines, multiplier: mult } });
      return { secret, state: fin };
    }

    const cell = move?.cell;
    if (!Number.isInteger(cell) || cell < 0 || cell > 24 || state.opened.includes(cell)) throw new HttpError(400, "bad_cell");

    if (mines.includes(cell)) {
      const payouts = s.mode === "duo" ? { [p1]: 0, [p2]: 0 } : { [other]: pot(s), [uid]: 0 };
      const fin = await finishSession(tx, s, { payouts, winner: s.mode === "duo" ? null : other, reason: "mine", reveal: { mines, hit: cell } });
      return { secret, state: fin };
    }

    state.opened = [...state.opened, cell];
    state.turn = other;
    state.deadline = Date.now() + TURN_SECONDS * 1000;
    state.multiplier = minesMultiplier(state.opened.length, mines.length, commission);

    if (state.opened.length === 25 - mines.length) {
      const mult = state.multiplier;
      const payouts = s.mode === "duo"
        ? { [p1]: round2(bet * mult), [p2]: round2(bet * mult) }
        : { [p1]: bet, [p2]: bet };
      const fin = await finishSession(tx, s, { payouts, refund: s.mode !== "duo", reason: "cleared", reveal: { mines, multiplier: mult } });
      return { secret, state: fin };
    }
    await tx`update game_sessions set result = ${JSON.stringify(state)}::jsonb where id = ${s.id}`;
    return { secret, state };
  }

  /* ---------- ОДНОВРЕМЕННЫЕ ИГРЫ ---------- */
  if (state.moved.includes(uid)) throw new HttpError(409, "already_moved");

  if (s.slug === "dice") {
    if (move?.type !== "roll") throw new HttpError(400, "bad_move");
    secret.rolls = { ...secret.rolls, [uid]: randInt(6) + 1 };
  } else if (s.slug === "coin") {
    if (move?.pick !== "heads" && move?.pick !== "tails") throw new HttpError(400, "bad_move");
    secret.picks = { ...secret.picks, [uid]: move.pick };
  } else if (s.slug === "guess") {
    if (!Number.isInteger(move?.number) || move.number < 1 || move.number > 100) throw new HttpError(400, "bad_move");
    secret.picks = { ...secret.picks, [uid]: move.number };
  } else {
    throw new HttpError(400, "unknown_game");
  }
  state.moved = [...state.moved, uid];

  if (state.moved.length < 2) {
    await tx`update game_sessions set result = ${JSON.stringify(state)}::jsonb where id = ${s.id}`;
    return { secret, state };
  }

  // Оба походили — сервер вскрывает исход
  let reveal: Record<string, unknown> = {};
  let winner: string | null = null;
  let refund = false;

  if (s.slug === "dice") {
    const r1 = secret.rolls[p1], r2 = secret.rolls[p2];
    reveal = { rolls: secret.rolls };
    refund = r1 === r2;
    winner = refund ? null : r1 > r2 ? p1 : p2;
  } else if (s.slug === "coin") {
    const flip = randInt(2) ? "heads" : "tails";
    reveal = { flip, picks: secret.picks };
    if (secret.picks[p1] === secret.picks[p2]) refund = true;
    else winner = secret.picks[p1] === flip ? p1 : p2;
  } else {
    const draw = randInt(100) + 1;
    const d1 = Math.abs(secret.picks[p1] - draw), d2 = Math.abs(secret.picks[p2] - draw);
    reveal = { draw, picks: secret.picks };
    refund = d1 === d2;
    winner = refund ? null : d1 < d2 ? p1 : p2;
  }

  const loser = winner === p1 ? p2 : p1;
  const payouts = refund ? { [p1]: bet, [p2]: bet } : { [winner!]: pot(s), [loser]: 0 };
  const fin = await finishSession(tx, s, { payouts, winner, refund, reason: refund ? "tie" : "resolved", reveal });
  return { secret, state: fin };
}

// Sweep для cron: одна протухшая сессия в отдельной транзакции.
export async function resolveExpired(id: string): Promise<unknown | null> {
  return await sql.begin(async (tx) => {
    const [s] = await tx`
      select s.*, g.slug, g.config from game_sessions s join games g on g.id = s.game_id
      where s.id = ${id} and s.status = 'active' and s.mode in ('multi','duo')
      for update of s`;
    if (!s || Date.now() < Number(s.result?.deadline ?? Infinity)) return null;
    return await resolveTimeout(tx, s);
  });
}
           where id = ${s.id}`;
  return state;
}

// Банк победителя: две ставки минус комиссия дома.
export const pot = (s: any) => round2(Number(s.bet_amount) * 2 * (1 - Number(s.config?.commission ?? 0.05)));