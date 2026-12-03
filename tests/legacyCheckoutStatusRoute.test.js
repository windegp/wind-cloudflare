import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/apiGuards", async (importOriginal) => ({
  ...(await importOriginal()),
  enforceRateLimit: vi.fn(async () => null),
}));
vi.mock("@/lib/legacyCardPayment", () => ({ verifyLegacyCardPaid: vi.fn() }));

import { POST } from "@/app/api/legacy-checkout-status/route";
import { verifyLegacyCardPaid } from "@/lib/legacyCardPayment";
import { OrderStoreError } from "@/lib/serverOrderStore";

const call = (body) => POST(new Request("https://windeg.com/api/legacy-checkout-status", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
}));

beforeEach(() => {
  vi.clearAllMocks();
  verifyLegacyCardPaid.mockReset();
});

describe("POST /api/legacy-checkout-status", () => {
  it("returns pending for an unpaid legacy order", async () => {
    verifyLegacyCardPaid.mockResolvedValue({ paid: false, reason: "NOT_PAID" });
    const res = await call({ orderId: "WIND-73183-B5", quoteToken: "q" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "pending", orderId: "WIND-73183-B5" });
  });

  it("returns paid with the signed total for a paid order", async () => {
    verifyLegacyCardPaid.mockResolvedValue({ paid: true, quote: { total: 917 } });
    const res = await call({ orderId: "WIND-73183-B5", quoteToken: "q" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "paid", orderId: "WIND-73183-B5", total: 917, currency: "EGP" });
  });

  it("returns invalid for a bad or expired credential", async () => {
    verifyLegacyCardPaid.mockRejectedValue(new OrderStoreError("INVALID_CHECKOUT_CREDENTIAL", 401));
    const res = await call({ orderId: "WIND-73183-B5", quoteToken: "bad" });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "INVALID_CHECKOUT_CREDENTIAL" });
  });

  it("rejects durable ids without calling the legacy verifier", async () => {
    const res = await call({ orderId: "WIND-D-12345678-1234-4123-8123-123456789012", quoteToken: "q" });
    expect(res.status).toBe(400);
    expect(verifyLegacyCardPaid).not.toHaveBeenCalled();
  });
});
