// public/src/js/payments-handler.js
// Реальное пополнение: Telegram Stars (tg.openInvoice) + Crypto/TON/USDT
// через Supabase Edge Functions. Безопасный фолбэк — в main.js (guestMode).

export function setupPayments({
  tg,
  supabaseUrl,
  anonKey,
  getToken,
  onBalanceUpdate,   // (balance) => setBalance(balance)
  prependTx,         // (label, delta) => добавить в #tx-list
  showToast,
  haptic,
  formatBalanceText,
}) {
  /**
   * Универсальный вызов Supabase Edge Function.
   * JWT передаётся в Authorization, anonKey — в apikey.
   */
  async function callFunction(name, body) {
    const token = getToken?.();
    const res = await fetch(`${supabaseUrl}/functions/v1/${name}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: anonKey,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body ?? {}),
    });

    if (!res.ok) {
      let msg = `Ошибка ${name} (${res.status})`;
      try {
        const err = await res.json();
        if (err?.error) msg = err.error;
      } catch {}
      throw new Error(msg);
    }
    return res.json();
  }

  /* ---------------- TELEGRAM STARS ---------------- */

  async function openStarsInvoice(amountStars) {
    const amount = Math.max(1, Math.round(Number(amountStars) || 0));
    if (!amount) {
      haptic("warning");
      showToast("Укажите сумму пополнения", "warning");
      return;
    }

    // Вне Telegram openInvoice недоступен — фолбэк в main.js (guestMode) это уже отсекает.
    if (!tg?.openInvoice) {
      haptic("error");
      showToast("Оплата Stars доступна только в Telegram", "error");
      return;
    }

    try {
      haptic("light");
      const { invoice_link, payment_id } = await callFunction("create-stars-invoice", {
        amount,          // в звёздах
        currency: "XTR", // XTR = Telegram Stars
      });

      if (!invoice_link) throw new Error("Сервер не вернул invoice_link");

      tg.openInvoice(invoice_link, async (status) => {
        if (status === "paid") {
          try {
            const { balance } = await callFunction("confirm-stars-payment", {
              payment_id,
            });
            onBalanceUpdate(balance);
            prependTx("Пополнение · Telegram Stars", amount);
            showToast(`Баланс пополнен на ${formatBalanceText(amount)}`, "success");
            haptic("success");
          } catch (e) {
            showToast("Платёж прошёл, но баланс не обновлён. Обновите экран.", "warning");
          }
        } else if (status === "cancelled") {
          showToast("Оплата отменена", "warning");
          haptic("warning");
        } else if (status === "failed") {
          showToast("Оплата не прошла", "error");
          haptic("error");
        }
      });
    } catch (e) {
      haptic("error");
      showToast(e.message || "Не удалось создать счёт", "error");
    }
  }

  /* ---------------- TON / USDT ---------------- */

  async function createCryptoInvoice({ amount, currency = "TON" }) {
    const amt = Number(amount);
    if (!amt || amt <= 0) {
      haptic("warning");
      showToast("Укажите сумму пополнения", "warning");
      return;
    }
    if (!getToken?.()) {
      haptic("error");
      showToast("Войдите через Telegram для оплаты", "error");
      return;
    }

    try {
      haptic("light");
      const { pay_url, payment_id } = await callFunction("create-crypto-invoice", {
        amount: amt,
        currency, // "TON" | "USDT"
      });

      if (!pay_url) throw new Error("Сервер не вернул pay_url");

      if (tg?.openTelegramLink) tg.openTelegramLink(pay_url);
      else window.open(pay_url, "_blank", "noopener");

      // Поллинг статуса до 90 сек, шаг 3 сек
      let elapsed = 0;
      const poll = setInterval(async () => {
        elapsed += 3;
        try {
          const { status, balance } = await callFunction("check-payment", {
            payment_id,
          });

          if (status === "paid") {
            clearInterval(poll);
            onBalanceUpdate(balance);
            prependTx(`Пополнение · ${currency}`, amt);
            showToast(`Баланс пополнен (${currency})`, "success");
            haptic("success");
          } else if (status === "failed") {
            clearInterval(poll);
            showToast("Платёж не подтверждён", "error");
            haptic("error");
          }
        } catch {
          // тихо продолжаем поллинг
        }

        if (elapsed >= 90) clearInterval(poll);
      }, 3000);
    } catch (e) {
      haptic("error");
      showToast(e.message || "Не удалось создать счёт", "error");
    }
  }

  return { openStarsInvoice, createCryptoInvoice };
}