// Пользовательские платёжные операции (кастомный JWT из auth-функции).
// action: stars_invoice | ton_intent | withdraw
import { sql, handle, resolveProfile, HttpError } from "../_shared/util.ts";
import { Address } from "npm:@ton/core@0.56.3";

const BOT_TOKEN = Deno.env.get("BOT_TOKEN")!;
const PROJECT_WALLET = Deno.env.get("TON_PROJECT_WALLET")!; // адрес проекта для приёма USDT
// Официальный jetton-мастер USDT в сети TON
const USDT_MASTER = Deno.env.get("TON_USDT_MASTER") ?? "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs";
const TONCENTER = "https://toncenter.com/api/v3";
const TON_HEADERS: Record<string, string> = Deno.env.get("TONCENTER_API_KEY")
  ? { "X-API-Key": Deno.env.get("TONCENTER_API_KEY")! } : {};

const round6 = (n: number) => Math.round(n * 1e6) / 1e6; // USDT = 6 decimals

async function tgApi(method: string, body: unknown) {
  const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!data.ok) throw new HttpError(502, `telegram_${data.error_code}`);
  return data.result;
}

Deno.serve((req) => handle(req, async () => {
  const profile = await resolveProfile(req);
  const { action, amount, wallet } = await req.json().catch(() => { throw new HttpError(400, "bad_json"); });

  /* ---------- Stars: интент + invoice-ссылка для Telegram.WebApp.openInvoice ---------- */
  if (action === "stars_invoice") {
    const stars = Math.floor(Number(amount));
    if (!Number.isInteger(stars) || stars < 1 || stars > 10000) throw new HttpError(400, "bad_amount");
    const [intent] = await sql`
      insert into payment_intents (user_id, currency, amount)
      values (${profile.id}, 'stars', ${stars}) returning id`;
    const link = await tgApi("createInvoiceLink", {
      title: "Пополнение Stars",
      description: `${stars} Stars на игровой баланс`,
      payload: String(intent.id),
      provider_token: "",          // для XTR всегда пусто
      currency: "XTR",
      prices: [{ label: "Stars", amount: stars }],
    });
    return { invoice_link: link, intent_id: intent.id };
  }

  /* ---------- USDT: интент с уникальным memo + адрес проекта + QR-данные ---------- */
  if (action === "ton_intent") {
    const usdt = round6(Number(amount));
    if (!(usdt >= 1 && usdt <= 100000)) throw new HttpError(400, "bad_amount");

    // memo — короткий уникальный комментарий; по нему watcher матчит перевод
    let intent;
    for (let i = 0; i < 3 && !intent; i++) {
      const memo = crypto.randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase();
      [intent] = await sql`
        insert into payment_intents (user_id, currency, amount, memo)
        values (${profile.id}, 'usdt', ${usdt}, ${memo})
        on conflict (memo) where memo is not null do nothing
        returning id, memo, expires_at`;
    }
    if (!intent) throw new HttpError(500, "memo_collision");

    // Jetton-кошелёк отправителя — для one-click перевода через TON Connect
    let senderJettonWallet: string | null = null;
    if (wallet) {
      try {
        Address.parse(wallet);
        const r = await fetch(`${TONCENTER}/jetton/wallets?owner_address=${wallet}&jetton_address=${USDT_MASTER}&limit=1`, { headers: TON_HEADERS });
        if (r.ok) senderJettonWallet = (await r.json()).jetton_wallets?.[0]?.address ?? null;
      } catch { /* кошелёк не подключён — останется ручной перевод по адресу+memo */ }
    }
    return {
      intent_id: intent.id, memo: intent.memo, amount: usdt, expires_at: intent.expires_at,
      project_wallet: PROJECT_WALLET, jetton_master: USDT_MASTER,
      sender_jetton_wallet: senderJettonWallet,
    };
  }

  /* ---------- Вывод: только USDT. Stars — внутренний баланс, вывод запрещён ---------- */
  if (action === "withdraw") {
    const sum = round6(Number(amount));
    if (!(sum > 0)) throw new HttpError(400, "bad_amount");
    let addr: string;
    try { addr = Address.parse(wallet).toString({ urlSafe: true }); }
    catch { throw new HttpError(400, "bad_wallet"); }

    return await sql.begin(async (tx) => {
      const [p] = await tx`select balance_usdt::float8 as b from profiles where id = ${profile.id} for update`;
      if (p.b < sum) throw new HttpError(400, "insufficient_usdt");
      // Резервируем сумму СРАЗУ, чтобы нельзя было вывести дважды; при reject вернём
      await tx`update profiles set balance_usdt = balance_usdt - ${sum} where id = ${profile.id}`;
      const [t] = await tx`
        insert into transactions (user_id, type, amount, currency, status, meta)
        values (${profile.id}, 'withdraw', ${-sum}, 'usdt', 'pending', ${JSON.stringify({ wallet: addr })}::jsonb)
        returning id, created_at`;
      return { withdraw_id: t.id, status: "pending" };
    });
  }

  throw new HttpError(400, "bad_action");
}));