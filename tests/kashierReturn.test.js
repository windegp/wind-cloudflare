// رجوع كاشير الموقَّع: توقيع HMAC على الترتيب الثابت + مطابقة المبلغ والعملة
// مع المحاولة المحفوظة. المسار للقراءة فقط ولا يكتب أي أثر.
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  store: { get: vi.fn(), commit: vi.fn() },
  verifyQuote: vi.fn(),
}));

vi.mock("@/lib/apiGuards", () => ({ enforceRateLimit: vi.fn(async () => null) }));
vi.mock("@/lib/durableCheckout", () => ({ CHECKOUT_ATTEMPTS: "WindCheckoutAttempts" }));
vi.mock("@/lib/serverOrderStore", () => ({ serverOrderStore: h.store }));
vi.mock("@/lib/checkoutQuoteToken", () => ({ verifyCheckoutQuote: h.verifyQuote }));

import { POST } from "@/app/api/checkout-verify/route";
import { buildKashierReturnSignatureBody, signKashierReturn, timingSafeEqualHex, verifyKashierReturnSignature } from "@/lib/kashierReturn";

const KEY = "test-payment-api-key";
const ORDER = "WIND-D-11111111-2222-4333-8444-555555555555";
const QUOTE = "payload.signature";

const params = () => ({
  paymentStatus: "SUCCESS",
  maskedCard: "512345******2346",
  merchantOrderId: ORDER,
  orderId: "9ad06b17-755b-4e21-9774-aff3e2726ac9",
  cardBrand: "Mastercard",
  orderReference: "ORD-1",
  transactionId: "TX-1",
  amount: "1660.00",
  currency: "EGP",
});

const attempt = (overrides = {}) => ({
  data: {
    status: "pending_payment",
    paymentMethod: "card",
    orderNumber: 1001,
    customer: { email: "a@b.com", phone: "01055351494" },
    financials: { total: 1660, currency: "EGP" },
    ...overrides,
  },
});

async function post(body) {
  const response = await POST(new Request("https://windeg.com/api/checkout-verify", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }));
  return { status: response.status, body: await response.json() };
}

const run = async (returnParams, { orderId = ORDER, attemptData = attempt() } = {}) => {
  h.store.get.mockResolvedValue(attemptData);
  return post({ orderId, quoteToken: QUOTE, returnParams });
};

beforeEach(() => {
  process.env.KASHIER_API_KEY = KEY;
  h.store.get.mockReset();
  h.store.commit.mockReset();
  h.verifyQuote.mockReset();
  h.verifyQuote.mockResolvedValue({ total: 1660, customerIdentity: { email: "a@b.com", phone: "01055351494" } });
});

afterEach(() => {
  delete process.env.KASHIER_API_KEY;
});

describe("توقيع رجوع كاشير", () => {
  it("يبني السلسلة بالترتيب الثابت ويستبدل الغائب بـnull", () => {
    expect(buildKashierReturnSignatureBody({})).toBe(
      "paymentStatus=null&cardDataToken=null&maskedCard=null&merchantOrderId=null&orderId=null&cardBrand=null&orderReference=null&transactionId=null&amount=null&currency=null"
    );
    expect(buildKashierReturnSignatureBody({ paymentStatus: "SUCCESS", amount: "1660.00" }))
      .toMatch(/^paymentStatus=SUCCESS&cardDataToken=null&maskedCard=null&merchantOrderId=null&orderId=null&cardBrand=null&orderReference=null&transactionId=null&amount=1660\.00&currency=null$/);
  });

  it("مقارنة ثابتة الزمن ترفض المختلف", () => {
    expect(timingSafeEqualHex("abcd", "abcd")).toBe(true);
    expect(timingSafeEqualHex("abcd", "abce")).toBe(false);
    expect(timingSafeEqualHex("abcd", "abcde")).toBe(false);
    expect(timingSafeEqualHex(null, "abcd")).toBe(false);
  });

  it("يرفض توقيعًا غير سداسي أو مفتاحًا غائبًا", async () => {
    const signed = { ...params(), signature: await signKashierReturn(params(), KEY) };
    expect(await verifyKashierReturnSignature(signed, KEY)).toBe(true);
    expect(await verifyKashierReturnSignature({ ...signed, signature: "zz" }, KEY)).toBe(false);
    expect(await verifyKashierReturnSignature(signed, "")).toBe(false);
    expect(await verifyKashierReturnSignature({ ...params() }, KEY)).toBe(false);
  });
});

describe("مسار /api/checkout-verify", () => {
  it("توقيع صحيح ومبلغ مطابق ⇒ paid بلا أي كتابة", async () => {
    const signed = { ...params(), signature: await signKashierReturn(params(), KEY) };
    const result = await run(signed);
    expect(result).toMatchObject({ status: 200, body: { status: "paid", total: 1660, orderNumber: 1001 } });
    expect(h.store.commit).not.toHaveBeenCalled();
  });

  it("بارامتر غائب يُوقَّع بـnull ويُقبل", async () => {
    const partial = { ...params() };
    delete partial.maskedCard;
    delete partial.cardBrand;
    const signed = { ...partial, signature: await signKashierReturn(partial, KEY) };
    expect(await run(signed)).toMatchObject({ status: 200, body: { status: "paid" } });
  });

  it("توقيع معدَّل ⇒ unverified", async () => {
    const signed = { ...params(), signature: await signKashierReturn(params(), KEY) };
    expect(await run({ ...signed, amount: "1.00" })).toMatchObject({ status: 200, body: { status: "unverified" } });
    expect(await run({ ...signed, signature: "a".repeat(64) })).toMatchObject({ status: 200, body: { status: "unverified" } });
    expect(h.store.commit).not.toHaveBeenCalled();
  });

  it("مبلغ أو عملة مخالفة للمحاولة ⇒ unverified ولو صحّ التوقيع", async () => {
    const otherAmount = { ...params(), amount: "10.00" };
    expect(await run({ ...otherAmount, signature: await signKashierReturn(otherAmount, KEY) }))
      .toMatchObject({ status: 200, body: { status: "unverified" } });
    const otherCurrency = { ...params(), currency: "USD" };
    expect(await run({ ...otherCurrency, signature: await signKashierReturn(otherCurrency, KEY) }))
      .toMatchObject({ status: 200, body: { status: "unverified" } });
  });

  it("بارامترات ناقصة ⇒ unverified", async () => {
    expect(await run({})).toMatchObject({ status: 200, body: { status: "unverified" } });
    expect(await run({ ...params() })).toMatchObject({ status: 200, body: { status: "unverified" } });
    expect(await post({ orderId: ORDER, quoteToken: QUOTE })).toMatchObject({ status: 200, body: { status: "unverified" } });
  });

  it("رجوع يخصّ طلبًا آخر ⇒ unverified", async () => {
    const otherOrder = { ...params(), merchantOrderId: "WIND-D-99999999-2222-4333-8444-555555555555" };
    expect(await run({ ...otherOrder, signature: await signKashierReturn(otherOrder, KEY) }))
      .toMatchObject({ status: 200, body: { status: "unverified" } });
  });

  // عقد جديد: رجوع موقَّع يقول FAILURE صار يُبلَّغ صراحةً بـ«failed» حتى ترسم
  // صفحة الشكر حالة فشل ولا ترسم أي تأكيد. قبل ذلك كان يرجع unverified فيبقى
  // الإيصال المحلي (بلا حالة) يُقرأ كأنه تأكيد.
  it("رجوع موقَّع بحالة غير ناجحة ⇒ failed", async () => {
    const failure = { ...params(), paymentStatus: "FAILURE" };
    expect(await run({ ...failure, signature: await signKashierReturn(failure, KEY) }))
      .toMatchObject({ status: 200, body: { status: "failed" } });
    expect(h.store.commit).not.toHaveBeenCalled();
  });

  it("رجوع FAILURE بتوقيع غير صحيح ⇒ unverified لا failed", async () => {
    const failure = { ...params(), paymentStatus: "FAILURE", signature: "0".repeat(64) };
    expect(await run(failure)).toMatchObject({ status: 200, body: { status: "unverified" } });
  });

  it("طلب COD أو محاولة غير قابلة للدفع ⇒ unverified", async () => {
    const signed = { ...params(), signature: await signKashierReturn(params(), KEY) };
    expect(await run(signed, { attemptData: attempt({ paymentMethod: "cod", status: "confirmed" }) }))
      .toMatchObject({ status: 200, body: { status: "unverified" } });
    expect(await run(signed, { attemptData: attempt({ status: "cancelled" }) }))
      .toMatchObject({ status: 200, body: { status: "unverified" } });
    expect(await run(signed, { attemptData: null }))
      .toMatchObject({ status: 200, body: { status: "unverified" } });
  });

  it("توكن مخالف أو محاولة لعميل آخر ⇒ 401 بلا paid", async () => {
    const signed = { ...params(), signature: await signKashierReturn(params(), KEY) };
    h.verifyQuote.mockResolvedValue(null);
    expect(await run(signed)).toMatchObject({ status: 401, body: { status: "unverified" } });
    h.verifyQuote.mockResolvedValue({ total: 1660, customerIdentity: { email: "other@b.com", phone: "01055351494" } });
    expect(await run(signed)).toMatchObject({ status: 401, body: { status: "unverified" } });
    expect(h.store.commit).not.toHaveBeenCalled();
  });

  it("بدون KASHIER_API_KEY لا يتحقق شيء ⇒ unverified", async () => {
    delete process.env.KASHIER_API_KEY;
    const signed = { ...params(), signature: await signKashierReturn(params(), KEY) };
    expect(await run(signed)).toMatchObject({ status: 200, body: { status: "unverified" } });
  });
});
