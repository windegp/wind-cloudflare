// الطلبات اليدوية بتتبعت منها Purchase لـMeta من السيرفر مباشرة، واللوحة بتفتح
// على نسخ المعاينة كمان. الاختبار ده بيثبت حاجتين:
//   1. من هوست غير إنتاجي (windeg.pages.dev أو alias له أو localhost) الطلب
//      بيتعمل ويتحفظ عادي، لكن ما فيش أي إرسال لـMeta.
//   2. من الهوستين الإنتاجيين (windeg.com / www.windeg.com) الإرسال بيكمل زي
//      ما هو، بنفس event_id ونفس القيمة.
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
};

function postTo(hostname) {
  return POST(
    new Request(`https://${hostname}/api/admin/orders/manual`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(BODY),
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

describe("POST /api/admin/orders/manual — Meta Purchase من هوست إنتاجي فقط", () => {
  it("ما يبعتش Purchase من windeg.pages.dev، والطلب بيتعمل ويتحفظ عادي", async () => {
    const res = await postTo("windeg.pages.dev");
    expect(res.status).toBe(200);
    const body = await res.json();

    // الطلب نفسه ما اتأثرش: اتحسب سعره على السيرفر واتحفظ
    expect(body.success).toBe(true);
    expect(body.orderId).toBe(ORDER_ID);
    expect(body.totals.total).toBe(950);
    expect(mocks.createServerCheckoutQuote).toHaveBeenCalledTimes(1);
    expect(mocks.persistVerifiedCheckout).toHaveBeenCalledTimes(1);

    // ومفيش أي إرسال لـMeta
    expect(mocks.sendManualOrderPurchase).not.toHaveBeenCalled();
    expect(body.meta).toEqual({ sent: false, skipped: true, reason: "host_not_allowed" });
  });

  it("ما يبعتش Purchase من alias للمعاينة ولا من localhost", async () => {
    for (const hostname of ["abc123.windeg.pages.dev", "localhost", "127.0.0.1"]) {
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
      mocks.recordManualOrderCreator.mockResolvedValue({ recorded: true, existing: false, sameStaff: true });

      const body = await (await postTo(hostname)).json();
      expect(body.success, hostname).toBe(true);
      expect(mocks.sendManualOrderPurchase, hostname).not.toHaveBeenCalled();
      expect(body.meta, hostname).toEqual({ sent: false, skipped: true, reason: "host_not_allowed" });
    }
  });

  it("يبعت Purchase من windeg.com و www.windeg.com بنفس القيمة والـorderId", async () => {
    for (const hostname of ["windeg.com", "www.windeg.com"]) {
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

      const body = await (await postTo(hostname)).json();
      expect(mocks.sendManualOrderPurchase, hostname).toHaveBeenCalledTimes(1);
      const arg = mocks.sendManualOrderPurchase.mock.calls[0][0];
      expect(arg.orderId, hostname).toBe(ORDER_ID);
      expect(arg.financials.total, hostname).toBe(950);
      expect(body.meta, hostname).toEqual({ sent: true, status: 200, eventsReceived: 1 });
    }
  });

  it("الطلب التجريبي على هوست إنتاجي بيفضل متخطي لسبب test مش host_not_allowed", async () => {
    const body = await (
      await POST(
        new Request("https://windeg.com/api/admin/orders/manual", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...BODY, isTest: true }),
        }),
      )
    ).json();
    expect(mocks.sendManualOrderPurchase).not.toHaveBeenCalled();
    expect(body.meta).toEqual({ sent: false, skipped: true, reason: "test" });
  });
});
