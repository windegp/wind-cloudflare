// ============================================
// المرحلة صفر: بوابات المسار المؤجّل مستقلة
// ============================================
//
// كان `/api/checkout-attempt` يرفض العمل إلا إذا كانت الاستعادة والويب هوك
// والسرّ كلها مضبوطة، فلم يكن ممكنًا تشغيل الربط وحده. هذه الاختبارات تثبت:
//   ١) بكل الأعلام مطفأة: السلوك كما هو — ٥٠٣ NOT_ENABLED، ولا قراءة ولا كتابة.
//   ٢) المسار المؤجّل وحده (بلا استعادة ولا ويب هوك): الدفع عند الاستلام يمضي.
//   ٣) البطاقة مع ويب هوك مطفأ: رفض صريح ٥٠٣ CARD_PAYMENTS_PAUSED برسالة عربية،
//      ولا استمرار إلى الحفظ (لا طلب معلّق إلى الأبد).
//   ٤) البطاقة مع ويب هوك مشغّل: تمضي.
//   ٥) الاستعادة مشغّلة بلا سرّ: ترفض (السرّ شرطها هي، لا شرط المسار).
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(async () => null),
  persistVerifiedCheckout: vi.fn(async () => ({ persisted: true, orderId: "WIND-D-1", status: "confirmed", paymentMethod: "cod" })),
  assertCheckoutPaymentConfiguration: vi.fn(),
  checkoutIframeData: vi.fn(async () => ({ iframeUrl: "x" })),
  assertOrderStoreConfiguration: vi.fn(),
  resolveCheckoutBostaArea: vi.fn(async () => null),
  readSession: vi.fn(async () => null),
}));

vi.mock("@/lib/apiGuards", () => ({ enforceRateLimit: mocks.enforceRateLimit }));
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
vi.mock("@/lib/checkoutPaymentSetup", () => ({
  assertCheckoutPaymentConfiguration: mocks.assertCheckoutPaymentConfiguration,
  checkoutIframeData: mocks.checkoutIframeData,
}));
vi.mock("@/lib/serverOrderStore", () => ({ assertOrderStoreConfiguration: mocks.assertOrderStoreConfiguration }));
// مهام الطلب تُنفَّذ داخل نفس الطلب بعد الحفظ — لا تُشغَّل هنا فعليًا.
vi.mock("@/lib/checkoutDeliveryHandlers", () => ({ checkoutDeliveryHandlers: () => ({}) }));
vi.mock("@/lib/checkoutInlineOutbox", () => ({ runOrderOutboxInline: vi.fn(async () => ({})) }));
vi.mock("@/lib/whatsappSend", () => ({ dispatchInBackground: vi.fn(async (p) => { await p; return { background: false }; }) }));
vi.mock("@/lib/bostaCheckoutArea", () => ({ resolveCheckoutBostaArea: mocks.resolveCheckoutBostaArea }));
vi.mock("@/lib/accountFlags", () => ({ isAccountOtpEnabled: () => false }));
vi.mock("@/lib/otpStore", () => ({ readSession: mocks.readSession }));
vi.mock("@/lib/customerAccount", () => ({ normalizeAccountPhone: (v) => (v ? String(v) : "") }));
vi.mock("@/lib/customerSession", () => ({
  SESSION_COOKIE: "wind_account",
  sessionIsValid: () => false,
  verifySessionToken: async () => null,
}));

const { POST } = await import("@/app/api/checkout-attempt/route");

const FIELDS = {
  FIREBASE_PROJECT_ID: "wind-reviews",
  CHECKOUT_DURABLE_ENABLED: "true",
  CHECKOUT_RECOVERY_ENABLED: "",
  CHECKOUT_DURABLE_WEBHOOK_ENABLED: "",
  CHECKOUT_RECOVERY_SECRET: "",
};

function setEnv(overrides = {}) {
  for (const [key, value] of Object.entries({ ...FIELDS, ...overrides })) {
    if (value === "") delete process.env[key];
    else process.env[key] = value;
  }
}

const call = (body) => POST(new Request("https://windeg.com/api/checkout-attempt", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
}));

const COD = { orderId: "WIND-D-1111-2222-4333-8444-555566667777", paymentMethod: "cod", quoteToken: "signed", formData: {} };
const CARD = { ...COD, paymentMethod: "card" };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.enforceRateLimit.mockResolvedValue(null);
});

describe("المرحلة صفر — بوابات مستقلة", () => {
  it("بكل الأعلام مطفأة: ٥٠٣ NOT_ENABLED، ولا قراءة ولا كتابة", async () => {
    setEnv({ CHECKOUT_DURABLE_ENABLED: "" });
    const response = await call(COD);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "NOT_ENABLED" });
    expect(mocks.persistVerifiedCheckout).not.toHaveBeenCalled();
    expect(mocks.assertOrderStoreConfiguration).not.toHaveBeenCalled();
  });

  it("المسار وحده، بلا استعادة ولا ويب هوك: الدفع عند الاستلام يمضي", async () => {
    setEnv();
    const response = await call(COD);
    expect(response.status).toBe(200);
    expect(mocks.persistVerifiedCheckout).toHaveBeenCalledTimes(1);
  });

  it("البطاقة مع ويب هوك مطفأ: رفض صريح ٥٠٣ برسالة عربية، ولا حفظ", async () => {
    setEnv();
    const response = await call(CARD);
    const body = await response.json();
    expect(response.status).toBe(503);
    expect(body.code).toBe("CARD_PAYMENTS_PAUSED");
    expect(body.error).toBe("الدفع بالبطاقة غير متاح مؤقتًا. اختر الدفع عند الاستلام، أو حاول لاحقًا.");
    expect(mocks.persistVerifiedCheckout).not.toHaveBeenCalled();
  });

  it("البطاقة مع ويب هوك مشغّل: تمضي", async () => {
    setEnv({ CHECKOUT_DURABLE_WEBHOOK_ENABLED: "true" });
    const response = await call(CARD);
    expect(response.status).toBe(200);
    expect(mocks.persistVerifiedCheckout).toHaveBeenCalledTimes(1);
  });

  it("الاستعادة مشغّلة بلا سرّ: ترفض، لأن السرّ شرطها هي", async () => {
    setEnv({ CHECKOUT_RECOVERY_ENABLED: "true" });
    const response = await call(COD);
    expect(response.status).toBe(503);
    expect(mocks.persistVerifiedCheckout).not.toHaveBeenCalled();
  });

  it("الاستعادة مشغّلة بسرّ صحيح: تمضي (ولا تُطلب من الويب هوك)", async () => {
    setEnv({ CHECKOUT_RECOVERY_ENABLED: "true", CHECKOUT_RECOVERY_SECRET: "x".repeat(32) });
    const response = await call(COD);
    expect(response.status).toBe(200);
  });

  it("مشروع Firebase غير المتوقع: يرفض كما كان", async () => {
    setEnv({ FIREBASE_PROJECT_ID: "other-project" });
    const response = await call(COD);
    expect(response.status).toBe(503);
    expect(mocks.persistVerifiedCheckout).not.toHaveBeenCalled();
  });
});
