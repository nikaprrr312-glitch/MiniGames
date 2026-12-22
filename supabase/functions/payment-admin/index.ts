// Админ-операции: list | confirm | reject. Доступ — только admin_users.
// confirm deposit → зачисление balance_usdt; confirm withdraw → админ уже отправил
// USDT вручную и передаёт tx_hash; reject withdraw → возврат зарезервированной суммы.
import { sql, handle, resolveProfile, HttpError } from "../_shared/util.ts";

Deno.serve((req) => handle(req, async () => {
  const profile = await resolveProfile(req);
  const [adm] = await sql`
    select 1 as ok from admin_users a join profiles p on p.telegram_id = a.telegram_id
    where p.id = ${profile.id}`;
  if (!adm) throw new HttpError(403, "not_admin");

  const { action, tx_id, tx_hash } = await req.json().catch(() => { throw new HttpError(400, "bad_json"); });

  if (action === "list") {
    const items = await sql`
      select t.*, p.nickname, p.telegram_id from transactions t join profiles p on p.id = t.user_id
      where t.status = 'pending' and t.currency = 'usdt'
      order by t.created_at limit 100`;
    return { items };
  }

  return await sql.begin(async (tx) => {
    const [t] = await tx`select * from transactions where id = ${tx_id} for update`;
    if (!t || t.status !== "pending") throw new HttpError(409, "not_pending");
    await tx`select id from profiles where id = ${t.user_id} for update`;

    if (action === "confirm" && t.type === "deposit") {
      await tx`update transactions set status = 'completed', processed_at = now() where id = ${t.id}`;
      await tx`update profiles set balance_usdt = balance_usdt + ${Number(t.amount)} where id = ${t.user_id}`;
    } else if (action === "confirm" && t.type === "withdraw") {
      if (!tx_hash) throw new HttpError(400, "tx_hash_required"); // доказательство ручной отправки
      await tx`update transactions set status = 'completed', processed_at = now(),
               meta = meta || ${JSON.stringify({ tx_hash })}::jsonb where id = ${t.id}`;
    } else if (action === "reject") {
      await tx`update transactions set status = 'rejected', processed_at = now() where id = ${t.id}`;
      if (t.type === "withdraw") {
        // Возврат резерва; депозит при reject не трогаем (деньги на кошельке проекта)
        await tx`update profiles set balance_usdt = balance_usdt + ${Math.abs(Number(t.amount))} where id = ${t.user_id}`;
      }
    } else {
      throw new HttpError(400, "bad_action");
    }
    return { ok: true };
  });
}));