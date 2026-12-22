// Наблюдатель входящих USDT (jetton) на адрес проекта. Бесплатный TON Center v3.
// Вызывается cron'ом (service_role) каждые 20 с. Найденный перевод → transaction
// type=deposit, status=pending. Зачисление — ТОЛЬКО после ручного подтверждения админом.
import { sql, handle, HttpError } from "../_shared/util.ts";
import { Address } from "npm:@ton/core@0.56.3";
import { timingSafeEqual } from "node:crypto";

const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const PROJECT_WALLET = Deno.env.get("TON_PROJECT_WALLET")!;
const USDT_MASTER = Deno.env.get("TON_USDT_MASTER") ?? "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs";
const TON_HEADERS: Record<string, string> = Deno.env.get("TONCENTER_API_KEY")
  ? { "X-API-Key": Deno.env.get("TONCENTER_API_KEY")! } : {};

function isService(req: Request): boolean {
  const a = new TextEncoder().encode(req.headers.get("authorization") ?? "");
  const b = new TextEncoder().encode(`Bearer ${SERVICE_KEY}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

Deno.serve((req) => handle(req, async () => {
  if (!isService(req)) throw new HttpError(403, "forbidden");

  const project = Address.parse(PROJECT_WALLET).toRawString();
  const master = Address.parse(USDT_MASTER).toRawString();

  // actions с типом JettonTransfer: payload.comment содержит наш memo
  const res = await fetch(
    `https://toncenter.com/api/v3/actions?owner_address=${PROJECT_WALLET}&supported_action_types=JettonTransfer&limit=40&sort=desc`,
    { headers: TON_HEADERS },
  );
  if (!res.ok) throw new HttpError(502, "toncenter_error");
  const { actions = [] } = await res.json();

  let matched = 0;
  for (const a of actions) {
    if (a.type !== "JettonTransfer" || !a.success) continue;
    const p = a.payload ?? {};
    try {
      if (Address.parse(p.destination).toRawString() !== project) continue;
      if (Address.parse(p.jetton_master).toRawString() !== master) continue;
    } catch { continue; }
    const memo = String(p.comment ?? "").trim();
    const received = Number(p.amount) / 1e6; // USDT: 6 decimals
    if (!memo || !(received > 0)) continue;

    await sql.begin(async (tx) => {
      const [intent] = await tx`
        select * from payment_intents
        where memo = ${memo} and currency = 'usdt' and status in ('created','detected')
        for update`;
      if (!intent) return; // перевод с неизвестным memo — админ разберёт вручную

      // Идемпотентность: action_id уникален → повторный обход не задвоит депозит
      const [dep] = await tx`
        insert into transactions (user_id, type, amount, currency, status, external_id, memo, meta)
        values (${intent.user_id}, 'deposit', ${received}, 'usdt', 'pending', ${a.action_id}, ${memo},
                ${JSON.stringify({ tx_hash: a.transactions?.[0] ?? null, from: p.source ?? null, expected: Number(intent.amount) })}::jsonb)
        on conflict (external_id) where external_id is not null do nothing
        returning id`;
      if (!dep) return;
      await tx`update payment_intents set status = 'detected', tx_hash = ${a.transactions?.[0] ?? null} where id = ${intent.id}`;
      matched++;
    });
  }
  return { matched };
}));