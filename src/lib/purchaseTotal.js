/**
 * Thank-you Purchase total: only a real finite number counts.
 * Number(null) and Number("") are both 0, so a Number() coercion would let
 * a bogus zero through — the exact 0-value Purchase bug this guard exists
 * to prevent. A real 0 (100% discount) is a legitimate purchase total and
 * is accepted; numeric strings are rejected, never coerced.
 */
export function isReportableTotal(value) {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Pick the Purchase total to report: the server-verified total first,
 * the receipt's saved total as fallback. Returns undefined when neither
 * is a real finite number — the caller must skip the fire in that case
 * (and must not mark the order as sent, so a later retry can report it).
 */
export function resolvePurchaseTotal(serverTotal, savedTotal) {
  if (isReportableTotal(serverTotal)) return serverTotal;
  if (isReportableTotal(savedTotal)) return savedTotal;
  return undefined;
}
