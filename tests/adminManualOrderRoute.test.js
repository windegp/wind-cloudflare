// Tests for POST /api/admin/orders/manual — the admin-created order for
// customers who order from messages. It must reuse the canonical checkout
// path: server pricing, signed quote, same persistence, same delivery jobs,
// plus one server-side Meta Purchase.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyAdminPermission: vi.fn(),
  enforceRateLimit: vi.fn(),
  createServerCheckoutQuote: vi.fn(),
  signCheckoutQuote: vi.fn(),
  persistVerifiedCheckout: vi.fn(),
  checkoutDeliveryHandlers: vi.fn(),
  processCheckoutJob: vi.fn(),
  sendManualOrderPurchase: vi.fn(),
  recordManualOrderCreator: vi.fn(),
}));

vi.mock("@/lib/verifyAdminIdToken", () => ({
  verifyAdminPermission: mocks.verifyAdminPermission,
}));
vi.mock("@/lib/apiGuards", () => ({
  enforceRateLimit: mocks.enforceRateLimit,
}));
vi.mock("@/lib/serverCheckoutPricing", () => ({
  createServerCheckoutQuote: mocks.createServerCheckoutQuote,
  CheckoutQuoteError: class CheckoutQuoteError extends Error {
    constructor(message, status = 400) {
      super(message);
      this.status = status;
    }
  },
}));
vi.mock("@/lib/checkoutQuoteToken", () => ({ signCheckoutQuote: mocks.signCheckoutQuote }));
vi.mock("@/lib/durableCheckout", () => ({
  persistVerifiedCheckout: mocks.persistVerifiedCheckout,
  CheckoutPersistenceError: class CheckoutPersistenceError extends Error {
    constructor(code, status = 400, message = "failed") {
      super(message);
      this.code = code;
      this.status = status;
    }
  },
}));
vi.mock("@/lib/bostaCheckoutArea", () => ({ resolveCheckoutBostaArea: vi.fn(async () => null) }));
vi.mock("@/lib/checkoutDeliveryHandlers", () => ({
  checkoutDeliveryHandlers: mocks.checkoutDeliveryHandlers,
}));
vi.mock("@/lib/checkoutOutbox", () => ({ processCheckoutJob: mocks.processCheckoutJob }));
vi.mock("@/lib/metaPurchaseEvent", () => ({
  sendManualOrderPurchase: mocks.sendManualOrderPurchase,
}));
vi.mock("@/lib/manualOrderAudit", () => ({
  recordManualOrderCreator: mocks.recordManualOrderCreator,
}));
vi.mock("@/lib/firestoreAdmin", () => ({
  firestoreAdminGet: vi.fn(),
  parseFirestoreDoc: vi.fn(),
}));

import { POST } from "@/app/api/admin/orders/manual/route";

const REQUEST_ID = "550e8400-e29b-41d4-a716-446655440000";
const ORDER_ID = `WIND-${REQUEST_ID}`;
const STAFF = { ok: true, uid: "staff-1", role: "orders", status: 200 };

const QUOTE = {
  subtotal: 1000,
  discount: 100,
  shipping: 50,
  total: 950,
  currency: "EGP",
  lineItems: [{ productId: "prod-1", qty: 2, price: 500 }],
};

const BODY = {
  requestId: REQUEST_ID,
  paymentMethod: "cod",
  customer: {
    email: "customer@example.com",
    phone: "01012345678",
    firstName: "إسلام",
    address: "١٢ شارع التحرير",
    city: "الدقي",
    governorate: "الجيزة",
  },
  lines: [{ productId: "prod-1", productHandle: "shirt", selectedColor: "أسود", selectedSize: "L", quantity: 2, price: 1 }],
  promoCode: "welcome10",
};

function post(body = BODY) {
  return POST(
    new Request("https://windeg.com/api/admin/orders/manual", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.verifyAdminPermission.mockResolvedValue(STAFF);
  mocks.enforceRateLimit.mockResolvedValue(null);
  mocks.createServerCheckoutQuote.mockResolvedValue({ ...QUOTE });
  mocks.signCheckoutQuote.mockResolvedValue("signed-token");
  mocks.persistVerifiedCheckout.mockResolvedValue({
    persisted: true,
    replay: false,
    orderId: ORDER_ID,
    orderNumber: 1005,
    status: "confirmed",
    paymentMethod: "cod",
  });
  mocks.checkoutDeliveryHandlers.mockReturnValue({ handlers: true });
  mocks.processCheckoutJob.mockResolvedValue({ state: "sent" });
  mocks.sendManualOrderPurchase.mockResolvedValue({ sent: true, status: 200, eventsReceived: 1 });
  mocks.recordManualOrderCreator.mockResolvedValue({ recorded: true, existing: false, sameStaff: true });
});

describe("POST /api/admin/orders/manual", () => {
  it("requires the orders.edit permission", async () => {
    mocks.verifyAdminPermission.mockResolvedValue({ ok: false, reason: "forbidden", status: 403 });
    const res = await post();
    expect(res.status).toBe(403);
    expect(mocks.createServerCheckoutQuote).not.toHaveBeenCalled();
  });

  it("prices on the server, signs the quote and persists with the canonical path", async () => {
    const res = await post();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.orderId).toBe(ORDER_ID);
    expect(body.orderNumber).toBe(1005);
    expect(body.totals).toEqual({ subtotal: 1000, discount: 100, shipping: 50, total: 950 });

    const quoteArgs = mocks.createServerCheckoutQuote.mock.calls[0][0];
    expect(quoteArgs.offersEnvironment).toBe("production");
    expect(quoteArgs.governorate).toBe("الجيزة");
    expect(quoteArgs.customerEmail).toBe("customer@example.com");
    expect(quoteArgs.promoCode).toBe("WELCOME10");
    // السعر اللي جاي من المتصفح اتشال قبل التسعير
    expect(quoteArgs.cartItems[0]).not.toHaveProperty("price");

    expect(mocks.signCheckoutQuote).toHaveBeenCalledWith(
      expect.objectContaining({ total: 950, customerIdentity: { email: "customer@example.com", phone: "01012345678", governorate: "الجيزة" } }),
      ORDER_ID,
    );
    expect(mocks.persistVerifiedCheckout).toHaveBeenCalledWith(
      expect.objectContaining({ orderId: ORDER_ID, paymentMethod: "cod", quoteToken: "signed-token" }),
      { isManualTestOrder: false },
    );
  });

  it("runs all five delivery jobs inline, WhatsApp after the order number", async () => {
    const body = await (await post()).json();
    expect(mocks.processCheckoutJob).toHaveBeenCalledTimes(5);
    expect(mocks.processCheckoutJob.mock.calls.map((call) => call[0])).toEqual([
      `${ORDER_ID}.customer_counters`,
      `${ORDER_ID}.customer_whatsapp`,
      `${ORDER_ID}.admin_email`,
      `${ORDER_ID}.customer_email`,
      `${ORDER_ID}.admin_push`,
    ]);
    expect(body.delivery).toEqual({ attempted: 5, sent: 5, failed: 0 });
  });

  it("sends one Meta Purchase for the created order", async () => {
    await post();
    expect(mocks.sendManualOrderPurchase).toHaveBeenCalledTimes(1);
    const arg = mocks.sendManualOrderPurchase.mock.calls[0][0];
    expect(arg.orderId).toBe(ORDER_ID);
    expect(arg.financials.total).toBe(950);
  });

  it("does not deliver or send Meta again on a replay", async () => {
    mocks.persistVerifiedCheckout.mockResolvedValue({
      persisted: true,
      replay: true,
      orderId: ORDER_ID,
      orderNumber: 1005,
      status: "confirmed",
      paymentMethod: "cod",
    });
    const body = await (await post()).json();
    expect(body.replay).toBe(true);
    expect(mocks.processCheckoutJob).not.toHaveBeenCalled();
    expect(mocks.sendManualOrderPurchase).not.toHaveBeenCalled();
    expect(body.meta).toEqual({ sent: false, skipped: true, reason: "replay" });
  });

  it("keeps the order when delivery or Meta fails", async () => {
    mocks.processCheckoutJob.mockRejectedValue(new Error("resend down"));
    mocks.sendManualOrderPurchase.mockResolvedValue({ sent: false, error: "meta_unreachable" });
    const res = await post();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.delivery).toEqual({ attempted: 5, sent: 0, failed: 5 });
    expect(body.meta.sent).toBe(false);
  });

  it("records which staff member created the order", async () => {
    const body = await (await post()).json();
    expect(mocks.recordManualOrderCreator).toHaveBeenCalledTimes(1);
    expect(mocks.recordManualOrderCreator.mock.calls[0][0]).toEqual({
      orderId: ORDER_ID,
      uid: "staff-1",
      role: "orders",
    });
    expect(body.audit).toEqual({ recorded: true, existing: false, sameStaff: true });
  });

  it("still fills the audit on a replay, without touching delivery or Meta", async () => {
    mocks.persistVerifiedCheckout.mockResolvedValue({
      persisted: true,
      replay: true,
      orderId: ORDER_ID,
      orderNumber: 1005,
      status: "confirmed",
      paymentMethod: "cod",
    });
    await post();
    expect(mocks.recordManualOrderCreator).toHaveBeenCalledTimes(1);
    expect(mocks.processCheckoutJob).not.toHaveBeenCalled();
  });

  it("keeps the order when the audit write fails", async () => {
    mocks.recordManualOrderCreator.mockResolvedValue({ recorded: false, reason: "ORDER_WRITE_CONFLICT" });
    const res = await post();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.audit).toEqual({ recorded: false, reason: "ORDER_WRITE_CONFLICT" });
  });

  it("rejects a card manual order before any pricing", async () => {
    const res = await post({ ...BODY, paymentMethod: "card" });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("INVALID_PAYMENT_METHOD");
    expect(mocks.createServerCheckoutQuote).not.toHaveBeenCalled();
  });

  it("rejects an order without a customer email", async () => {
    const res = await post({ ...BODY, customer: { ...BODY.customer, email: "" } });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("INVALID_EMAIL");
    expect(mocks.persistVerifiedCheckout).not.toHaveBeenCalled();
  });

  it("passes a rejected quote back to the page", async () => {
    const { CheckoutQuoteError } = await import("@/lib/serverCheckoutPricing");
    mocks.createServerCheckoutQuote.mockRejectedValue(new CheckoutQuoteError("المنتج غير متاح", 409));
    const res = await post();
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("quote_rejected");
    expect(mocks.persistVerifiedCheckout).not.toHaveBeenCalled();
  });

  it("passes a persistence conflict back with its own code", async () => {
    const { CheckoutPersistenceError } = await import("@/lib/durableCheckout");
    mocks.persistVerifiedCheckout.mockRejectedValue(
      new CheckoutPersistenceError("CHECKOUT_ID_REUSED", 409, "هذا الطلب محفوظ ببيانات مختلفة."),
    );
    const res = await post();
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("CHECKOUT_ID_REUSED");
    expect(mocks.processCheckoutJob).not.toHaveBeenCalled();
  });
});

// 🧪 Test orders: the admin ticks "طلب تجريبي" so the order exists for real
// but never reaches Meta and never moves the customer's counters.
describe("POST /api/admin/orders/manual — test order", () => {
  const TEST_BODY = { ...BODY, isTest: true };

  it("skips the Meta Purchase and the customer counters", async () => {
    const body = await (await post(TEST_BODY)).json();
    expect(body.success).toBe(true);
    expect(body.test).toBe(true);
    expect(mocks.sendManualOrderPurchase).not.toHaveBeenCalled();
    expect(body.meta).toEqual({ sent: false, skipped: true, reason: "test" });
    expect(mocks.processCheckoutJob).toHaveBeenCalledTimes(4);
    expect(mocks.processCheckoutJob.mock.calls.map((call) => call[0])).toEqual([
      `${ORDER_ID}.customer_whatsapp`,
      `${ORDER_ID}.admin_email`,
      `${ORDER_ID}.customer_email`,
      `${ORDER_ID}.admin_push`,
    ]);
    expect(body.delivery).toEqual({ attempted: 4, sent: 4, failed: 0 });
  });

  it("passes the trusted test marker to persistence and returns the document id as fallback", async () => {
    mocks.persistVerifiedCheckout.mockResolvedValueOnce({ orderId: ORDER_ID, status: "confirmed", isTest: true });
    const body = await (await post(TEST_BODY)).json();
    expect(mocks.persistVerifiedCheckout).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ orderId: ORDER_ID }), { isManualTestOrder: true },
    );
    expect(body).toMatchObject({ orderId: ORDER_ID, orderNumber: null, testMarked: true });
  });

  it("returns an old test receipt without writing staff audit, running jobs, or sending Meta", async () => {
    mocks.persistVerifiedCheckout.mockResolvedValueOnce({ orderId: ORDER_ID, status: "confirmed", orderNumber: 1851, replay: true, legacyTestReplay: true });
    const body = await (await post(TEST_BODY)).json();
    expect(body).toMatchObject({ success: true, replay: true, test: true, orderId: ORDER_ID, orderNumber: 1851 });
    expect(mocks.recordManualOrderCreator).not.toHaveBeenCalled();
    expect(mocks.processCheckoutJob).not.toHaveBeenCalled();
    expect(mocks.sendManualOrderPurchase).not.toHaveBeenCalled();
  });

  it("treats anything other than a boolean true as a normal order", async () => {
    await post({ ...BODY, isTest: "true" });
    expect(mocks.sendManualOrderPurchase).toHaveBeenCalledTimes(1);
    expect(mocks.persistVerifiedCheckout).toHaveBeenCalledWith(expect.anything(), { isManualTestOrder: false });
    expect(mocks.processCheckoutJob).toHaveBeenCalledTimes(5);
  });
});
