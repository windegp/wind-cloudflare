import { beforeEach, expect, it, vi } from "vitest";
vi.mock("@/lib/apiGuards", () => ({ enforceRateLimit: vi.fn(async () => null) }));
vi.mock("@/lib/durableCheckout", () => ({ persistVerifiedCheckout: vi.fn(), CheckoutPersistenceError: class extends Error {} }));
vi.mock("@/lib/serverOrderStore", () => ({ assertOrderStoreConfiguration: vi.fn() }));
vi.mock("@/lib/checkoutPaymentSetup", () => ({ assertCheckoutPaymentConfiguration: vi.fn(), checkoutIframeData: vi.fn(async () => ({ hash: "hash" })) }));
vi.mock("@/lib/bostaCheckoutArea", () => ({ resolveCheckoutBostaArea: vi.fn(async () => null) }));
vi.mock("@/lib/checkoutDeliveryHandlers", () => ({ checkoutDeliveryHandlers: vi.fn(() => ({ marker: "handlers" })) }));
vi.mock("@/lib/checkoutInlineOutbox", () => ({ runOrderOutboxInline: vi.fn(async () => ({ "job": { state: "sent" } })) }));
vi.mock("@/lib/whatsappSend", () => ({ dispatchInBackground: vi.fn(async (promise) => { await promise; return { background: false }; }) }));
import { POST } from "@/app/api/checkout-attempt/route";
import { persistVerifiedCheckout } from "@/lib/durableCheckout";
import { checkoutIframeData } from "@/lib/checkoutPaymentSetup";
import { runOrderOutboxInline } from "@/lib/checkoutInlineOutbox";
import { dispatchInBackground } from "@/lib/whatsappSend";
import { checkoutDeliveryHandlers } from "@/lib/checkoutDeliveryHandlers";
const call = (payload = {}) => POST(new Request("https://windeg.com/api/checkout-attempt", { method: "POST", body: JSON.stringify({ orderId: "WIND-route-1234", paymentMethod: "card", ...payload }) }));
beforeEach(() => {
  vi.clearAllMocks(); delete process.env.CHECKOUT_DURABLE_ENABLED;
  process.env.FIREBASE_PROJECT_ID = "wind-reviews"; process.env.CHECKOUT_RECOVERY_ENABLED = "true";
  process.env.CHECKOUT_DURABLE_WEBHOOK_ENABLED = "true"; process.env.CHECKOUT_RECOVERY_SECRET = "x".repeat(32);
  persistVerifiedCheckout.mockResolvedValue({ orderId: "WIND-route-1234", status: "pending_payment", paymentMethod: "card", financials: { total: 100 } });
});
it("disabled by default, missing prerequisites fail closed before persistence", async () => {
  expect((await call()).status).toBe(503); process.env.CHECKOUT_DURABLE_ENABLED = "true";
  delete process.env.CHECKOUT_RECOVERY_SECRET; expect((await call()).status).toBe(503); expect(persistVerifiedCheckout).not.toHaveBeenCalled();
});
it("payment setup only returned after persistence is confirmed", async () => {
  process.env.CHECKOUT_DURABLE_ENABLED = "true";
  const response = await call(); expect(response.status).toBe(200); expect((await response.json()).iframeData).toEqual({ hash: "hash" });
  expect(persistVerifiedCheckout.mock.invocationCallOrder[0]).toBeLessThan(checkoutIframeData.mock.invocationCallOrder[0]);
});
it("already paid retry never starts another payment", async () => {
  process.env.CHECKOUT_DURABLE_ENABLED = "true"; persistVerifiedCheckout.mockResolvedValueOnce({ orderId: "WIND-route-1234", status: "paid", paymentMethod: "card", financials: { total: 100 } });
  expect((await call()).status).toBe(200); expect(checkoutIframeData).not.toHaveBeenCalled();
});
it("uncertain persistence never starts payment or reports success", async () => {
  process.env.CHECKOUT_DURABLE_ENABLED = "true"; persistVerifiedCheckout.mockRejectedValueOnce(new Error("network"));
  expect((await call()).status).toBe(503); expect(checkoutIframeData).not.toHaveBeenCalled();
});

it("returns display number but keeps UUID as the payment setup reference", async () => {
  process.env.CHECKOUT_DURABLE_ENABLED = "true";
  persistVerifiedCheckout.mockResolvedValueOnce({ orderId: "WIND-D-a1b2c3d4-1234-4123-8123-123456789abc", orderNumber: 1001, status: "pending_payment", paymentMethod: "card", financials: { total: 100 } });
  const result = await (await call()).json();
  expect(result.orderNumber).toBe(1001);
  expect(checkoutIframeData).toHaveBeenCalledWith("WIND-D-a1b2c3d4-1234-4123-8123-123456789abc", 100);
});


it("never passes a server-side test option from public JSON", async () => {
  process.env.CHECKOUT_DURABLE_ENABLED = "true";
  const response = await call({ isTest: true, isManualTestOrder: true });
  expect(response.status).toBe(200);
  expect(persistVerifiedCheckout.mock.calls).toEqual([[expect.objectContaining({ isTest: true, isManualTestOrder: true })]]);
});

it("COD: مهام الطلب تُنفَّذ في نفس الطلب بعد الحفظ", async () => {
  process.env.CHECKOUT_DURABLE_ENABLED = "true";
  persistVerifiedCheckout.mockResolvedValueOnce({ orderId: "WIND-route-1234", status: "confirmed", paymentMethod: "cod", financials: { total: 100 } });

  const response = await call({ paymentMethod: "cod" });

  expect(response.status).toBe(200);
  expect(runOrderOutboxInline).toHaveBeenCalledWith({ orderId: "WIND-route-1234", handlers: { marker: "handlers" } });
  expect(checkoutDeliveryHandlers).toHaveBeenCalledTimes(1);
  expect(dispatchInBackground).toHaveBeenCalledTimes(1);
  // الترتيب: الحفظ أولًا، ثم المهام.
  expect(persistVerifiedCheckout.mock.invocationCallOrder[0])
    .toBeLessThan(dispatchInBackground.mock.invocationCallOrder[0]);
});

it("البطاقة: لا مهام ولا تنفيذ فوري", async () => {
  process.env.CHECKOUT_DURABLE_ENABLED = "true";
  await call();
  expect(runOrderOutboxInline).not.toHaveBeenCalled();
  expect(dispatchInBackground).not.toHaveBeenCalled();
});

it("فشل حفظ الطلب: لا مهام إطلاقًا", async () => {
  process.env.CHECKOUT_DURABLE_ENABLED = "true";
  persistVerifiedCheckout.mockRejectedValueOnce(new Error("network"));
  expect((await call({ paymentMethod: "cod" })).status).toBe(503);
  expect(runOrderOutboxInline).not.toHaveBeenCalled();
});
