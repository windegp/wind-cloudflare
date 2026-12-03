/**
 * Keyboard order for the checkout text fields. Enter moves focus down this list;
 * the last field closes the keyboard instead of submitting the order.
 */
export const CHECKOUT_FIELD_ORDER = [
  "email",
  "firstName",
  "lastName",
  "address",
  "landmark",
  "city",
  "governorate",
  "postalCode",
  "phone",
  "altPhone",
];

export function nextCheckoutField(name) {
  const index = CHECKOUT_FIELD_ORDER.indexOf(name);
  if (index < 0 || index >= CHECKOUT_FIELD_ORDER.length - 1) return null;
  return CHECKOUT_FIELD_ORDER[index + 1];
}

export function isLastCheckoutField(name) {
  return name === CHECKOUT_FIELD_ORDER[CHECKOUT_FIELD_ORDER.length - 1];
}

export function isPromoCodeField(name) {
  return name === "discountCode";
}

/**
 * What Enter should do for the focused element. Only text-like inputs are
 * handled; selects, checkboxes, radios and the submit button keep native behavior.
 */
export function resolveCheckoutEnterAction({ tagName, type, name } = {}) {
  if (tagName === "TEXTAREA") return { kind: "none" };
  if (tagName !== "INPUT") return { kind: "none" };
  if (["submit", "button", "checkbox", "radio"].includes(type)) return { kind: "none" };
  if (isPromoCodeField(name)) return { kind: "promo" };
  if (isLastCheckoutField(name)) return { kind: "blur" };
  const next = nextCheckoutField(name);
  return next ? { kind: "focus", next } : { kind: "none" };
}
