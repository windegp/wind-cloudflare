import { beforeEach, describe, expect, it, vi } from "vitest";

const claim = vi.fn();
const release = vi.fn();
vi.mock("@/lib/orderSendCap", () => ({
  claimOrderSend: (...args) => claim(...args),
  releaseOrderSend: (...args) => release(...args),
}));
const extras = vi.fn();
const ensureCode = vi.fn();
vi.mock("@/lib/orderEmailExtras", () => ({
  getOrderEmailExtras: (...args) => extras(...args),
  ensureNextOrderCode: (...args) => ensureCode(...args),
}));
const recordPromo = vi.fn();
vi.mock("@/lib/legacyPromoUsage", () => ({
  recordLegacyPromoUsage: (...args) => recordPromo(...args),
}));

import { sendLegacyCardPaidEmails } from "@/lib/legacyCardPaidEmail";

const order = {
  "Billing Name": "Ali Hassan",
  Email: "a@b.com",
  Phone: "01000000000",
  "Shipping Address1": "1 Test St",
  "Shipping City": "Cairo",
  "Shipping Province": "Cairo",
  Subtotal: 500,
  Shipping: 50,
  Total: 550,
  "Discount Amount": 0,
  lineItems: [{ productTitle: "P", price: 500, quantity: 1, selectedSize: "M", selectedColor: "red" }],
};

beforeEach(() => {
  vi.clearAllMocks();
  process.env.RESEND_API_KEY = "re_test";
  claim.mockResolvedValue(true);
  release.mockResolvedValue(undefined);
  extras.mockResolvedValue({ nextOrderDiscount: null, recommendations: [], heroImage: "" });
  recordPromo.mockResolvedValue({ recorded: true });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ id: "m1" }), { status: 200 })));
});

describe("sendLegacyCardPaidEmails", () => {
  it("sends the admin and customer paid confirmation once", async () => {
    const result = await sendLegacyCardPaidEmails({ orderId: "WIND-1-AB", orderData: order });
    expect(result.sent).toBe(true);
    expect(claim).toHaveBeenCalledWith("WIND-1-AB", 1);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls.map(([, init]) => init.headers["Idempotency-Key"])).toEqual([
      "order-WIND-1-AB-card-paid-customer",
      "order-WIND-1-AB-card-paid-admin",
    ]);
    expect(release).not.toHaveBeenCalled();
  });

  it("does nothing when the one-send claim is already used", async () => {
    claim.mockResolvedValue(false);
    const result = await sendLegacyCardPaidEmails({ orderId: "WIND-1-AB", orderData: order });
    expect(result).toEqual({ sent: false, alreadySent: true });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("releases the claim when a provider send fails so the page can retry", async () => {
    fetch
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "m1" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ message: "down" }), { status: 500 }));
    const result = await sendLegacyCardPaidEmails({ orderId: "WIND-1-AB", orderData: order });
    expect(result.sent).toBe(false);
    expect(release).toHaveBeenCalledWith("WIND-1-AB");
  });
});

describe("sendLegacyCardPaidEmails extras + promo usage", () => {
  it("includes next-order code/recommendations and records promo usage", async () => {
    extras.mockResolvedValue({
      nextOrderDiscount: { code: "WINDNEXT10", percent: 10 },
      recommendations: [{ id: "r1", title: "Rec One", price: 200, handle: "rec-one", images: ["https://x/r.jpg"] }],
      heroImage: "",
    });
    const signedQuote = {
      subtotal: 500, shipping: 50, total: 550, discount: 0, isFirstOrder: true,
      appliedPromo: { valid: true, code: "SAVE10", usageType: "single_use" },
      lineItems: order.lineItems,
    };
    const result = await sendLegacyCardPaidEmails({ orderId: "WIND-1-AB", orderData: order, signedQuote });
    expect(result.sent).toBe(true);
    expect(extras).toHaveBeenCalledWith(expect.objectContaining({
      orderId: "WIND-1-AB", isFirstOrder: true, items: order.lineItems,
    }));
    expect(recordPromo).toHaveBeenCalledWith(expect.objectContaining({
      orderId: "WIND-1-AB", promo: signedQuote.appliedPromo,
    }));
    const bodies = fetch.mock.calls.map(([, init]) => JSON.parse(init.body).html);
    expect(bodies[0]).toContain("WINDNEXT10");
    expect(bodies[0]).toContain("Rec One");
  });

  it("skips extras and promo recording for test orders", async () => {
    const result = await sendLegacyCardPaidEmails({
      orderId: "WIND-1-AB", orderData: { ...order, isTest: true },
    });
    expect(result.sent).toBe(true);
    expect(extras).not.toHaveBeenCalled();
    expect(recordPromo).not.toHaveBeenCalled();
  });

  it("still sends when promo recording fails", async () => {
    recordPromo.mockRejectedValue(new Error("store down"));
    const result = await sendLegacyCardPaidEmails({ orderId: "WIND-1-AB", orderData: order });
    expect(result.sent).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe("resend keeps the original delivery window", () => {
  it("uses the order's own Created at, not the webhook/send time", async () => {
    vi.useFakeTimers();
    try {
      // الطلب: الاثنين ٢١ ديسمبر ٢٣:٥٠ القاهرة. الإرسال: الثلاثاء ٠٠:٢٠ القاهرة.
      vi.setSystemTime(new Date("2026-12-21T22:20:00.000Z"));
      const result = await sendLegacyCardPaidEmails({
        orderId: "WIND-1-AB",
        orderData: { ...order, "Created at": "2026-12-21 23:50:00" },
      });
      expect(result.sent).toBe(true);
      const customer = fetch.mock.calls.map(([, init]) => JSON.parse(init.body).html)
        .find((html) => !html.includes("/admin/orders/"));
      expect(customer).toContain("من الأربعاء، 23 ديسمبر إلى الأحد، 27 ديسمبر");
      expect(customer).not.toContain("الخميس، 24 ديسمبر");
      expect(customer).not.toContain("الاثنين، 28 ديسمبر");
    } finally {
      vi.useRealTimers();
    }
  });
});
