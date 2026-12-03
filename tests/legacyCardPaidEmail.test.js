import { beforeEach, describe, expect, it, vi } from "vitest";

const claim = vi.fn();
const release = vi.fn();
vi.mock("@/lib/orderSendCap", () => ({
  claimOrderSend: (...args) => claim(...args),
  releaseOrderSend: (...args) => release(...args),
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
