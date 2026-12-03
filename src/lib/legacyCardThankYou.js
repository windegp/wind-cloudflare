export const LEGACY_STATUS_ENDPOINT = "/api/legacy-checkout-status";
const defaultWait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Poll the server until the Kashier webhook marks the legacy order paid.
 * Nothing is sent to the email provider and no Purchase event is fired while
 * the order is still pending. A short wait covers the normal webhook delay.
 */
export async function waitForLegacyCardPayment({
  orderId,
  quoteToken,
  fetchImpl = fetch,
  attempts = 6,
  intervalMs = 5000,
  wait = defaultWait,
} = {}) {
  let last = null;
  for (let i = 0; i < attempts; i++) {
    let response;
    let result = null;
    try {
      response = await fetchImpl(LEGACY_STATUS_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, quoteToken }),
      });
      result = await response.json().catch(() => null);
    } catch (_) {
      if (i === attempts - 1) return { status: "error", attempts: i + 1 };
      await wait(intervalMs);
      continue;
    }
    last = result;
    if (response.ok && result?.status === "paid") return { status: "paid", attempts: i + 1, result };
    if ([400, 401].includes(response.status)) return { status: "invalid", attempts: i + 1, result };
    if (i < attempts - 1) await wait(intervalMs);
  }
  return { status: "pending", attempts, result: last };
}

/**
 * Legacy thank-you confirmation: server-paid check first, then the existing
 * email endpoint. The email endpoint also re-checks the order, so a direct
 * caller cannot send a "paid" email without a verified payment reference.
 */
export async function confirmLegacyCardThankYou({
  receipt,
  fetchImpl = fetch,
  attempts = 6,
  intervalMs = 5000,
  wait,
  onPaid,
  purchaseAlreadySent = false,
} = {}) {
  const status = await waitForLegacyCardPayment({
    orderId: receipt?.orderId,
    quoteToken: receipt?.quoteToken,
    fetchImpl,
    attempts,
    intervalMs,
    wait,
  });
  if (status.status !== "paid") return { ...status, emailed: false, fired: false };

  let response;
  let body = null;
  try {
    response = await fetchImpl("/api/create-order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...receipt, paymentMethod: "card_success" }),
    });
    body = await response.json().catch(() => null);
  } catch (_) {
    return { status: "email_failed", attempts: status.attempts, emailed: false, fired: false };
  }
  if (!response.ok) {
    return {
      status: "email_failed",
      attempts: status.attempts,
      httpStatus: response.status,
      emailed: false,
      fired: false,
    };
  }

  const fired = !purchaseAlreadySent;
  if (fired) await onPaid?.(status.result);
  return {
    status: "paid",
    attempts: status.attempts,
    emailed: true,
    fired,
    result: status.result,
    email: body,
  };
}
