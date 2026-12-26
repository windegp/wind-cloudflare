import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ late: vi.fn() }));
vi.mock("@/lib/apiGuards", () => ({ isSameOrigin: () => true, enforceRateLimit: async () => null }));
const ORDER = "WIND-D-11111111-2222-4333-8444-555555555555";
vi.mock("@/lib/checkoutQuoteToken", () => ({ verifyCheckoutQuote: async () => ({ total: 100, customerIdentity: {} }) }));
vi.mock("@/lib/kashierReturn", () => ({ KASHIER_RETURN_FIELDS: ["merchantOrderId", "paymentStatus", "amount", "currency", "transactionId", "signature"], verifyKashierReturnSignature: async () => true }));
vi.mock("@/lib/lateCardPayment", async (original) => ({ ...(await original()), applyLateCardPayment: h.late }));
vi.mock("@/lib/serverOrderStore", async (original) => ({ ...(await original()), serverOrderStore: {
  get: async () => ({ data: { paymentMethod: "cod", status: "confirmed", customer: {}, financials: { total: 100, currency: "EGP" } } }) } }));

import { POST } from "@/app/api/checkout-verify/route";
import { decideLatePayment } from "@/lib/lateCardPayment";

const call = () => POST(new Request("https://windeg.com/api/checkout-verify", { method: "POST", body: JSON.stringify({
  orderId: ORDER, quoteToken: "t", returnParams: { merchantOrderId: ORDER, paymentStatus: "SUCCESS", amount: "100", currency: "EGP", transactionId: "TX1", signature: "x" } }) }));

describe("ثغرات شبكة أمان الدفع المتأخر", () => {
  it.each(["applied", "duplicate"])("رجوع موقّع ناجح على طلب COD يصل للشبكة (%s)", async (outcome) => {
    process.env.KASHIER_API_KEY = "k";
    h.late.mockResolvedValue({ outcome });
    expect(await (await call()).json()).toMatchObject({ status: "paid" });
    expect(h.late).toHaveBeenCalled();
  });

  it("طلب «جاهز للشحن» لا يُعلَّم مدفوعًا بصمت", () => {
    expect(decideLatePayment({ order: { Total: 100, Currency: "EGP", "Fulfillment Status": "prepared" },
      transactionId: "TX1", amount: 100, currency: "EGP" }).outcome).toBe("shipped");
  });
});
