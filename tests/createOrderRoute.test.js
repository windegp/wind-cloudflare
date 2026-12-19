import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const kvState = vi.hoisted(() => ({ store: new Map() }));

vi.mock("@/lib/apiGuards", async (importOriginal) => ({
  ...(await importOriginal()),
  enforceRateLimit: vi.fn(async () => null),
}));
vi.mock("@/lib/fcmAdmin", () => ({ sendNewOrderNotification: vi.fn(async () => {}) }));
vi.mock("@/lib/kv-cache", () => ({
  getKV: vi.fn(async () => ({
    get: async (key) => kvState.store.get(key) ?? null,
    put: async (key, value) => { kvState.store.set(key, value); },
  })),
}));
vi.mock("@/lib/legacyCardPayment", () => ({ verifyLegacyCardPaid: vi.fn() }));
vi.mock("@/lib/orderRequestGuard", () => ({ assertStoredOrderMatches: vi.fn(async () => ({})) }));
vi.mock("@/lib/firestoreAdmin", () => ({ firestoreAdminSet: vi.fn(async () => ({})) }));
// الترقيم الحقيقي محتاج Firestore؛ الافتراضي هنا إن التخصيص بيفشل، فالطلب
// بيكمل بالرقم المعروض على المستند زي الأول. الاختبارات اللي بتهمها
// التخصيص بتضبط النتيجة بنفسها.
vi.mock("@/lib/orderNumberAllocation", () => ({
  allocateOrderNumber: vi.fn(async () => {
    throw new Error("store unavailable");
  }),
}));

// No Worker execution context in tests by default: dispatchInBackground
// then awaits the work, which keeps the auto-send assertions
// deterministic. The background test below supplies a fake ctx.
const workerCtx = vi.hoisted(() => ({ current: null }));
vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: vi.fn(async () => {
    if (!workerCtx.current) throw new Error("no worker context");
    return workerCtx.current;
  }),
}));

import { POST } from "@/app/api/create-order/route";
import { sendNewOrderNotification } from "@/lib/fcmAdmin";
import { signCheckoutQuote } from "@/lib/checkoutQuoteToken";
import { verifyLegacyCardPaid } from "@/lib/legacyCardPayment";
import { assertStoredOrderMatches } from "@/lib/orderRequestGuard";
import { firestoreAdminSet } from "@/lib/firestoreAdmin";
import { allocateOrderNumber } from "@/lib/orderNumberAllocation";

const quote = {
  subtotal: 500,
  shipping: 50,
  total: 550,
  cartItems: [{ id: "p1", price: 500, qty: 1 }],
  lineItems: [
    {
      productTitle: '<script>alert(1)</script>',
      price: 500,
      quantity: 1,
      selectedSize: '"><b>L</b>',
      selectedColor: "red",
      image: "javascript:alert(1)",
    },
  ],
};

const formData = {
  firstName: "<b>Ali</b>",
  lastName: "x",
  phone: "01000000000",
  address: "<img src=x onerror=alert(1)>",
  city: "Cairo",
  governorate: "Cairo",
  email: "a@b.com",
};

const call = (body) =>
  POST(
    new Request("https://windeg.com/api/create-order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
  );

beforeEach(() => {
  vi.clearAllMocks();
  kvState.store.clear();
  verifyLegacyCardPaid.mockReset();
  verifyLegacyCardPaid.mockResolvedValue({ paid: false, reason: "NOT_PAID" });
  assertStoredOrderMatches.mockReset();
  assertStoredOrderMatches.mockResolvedValue({});
  process.env.CHECKOUT_QUOTE_SECRET = "test-checkout-quote-secret-0123456789abcdef";
  process.env.RESEND_API_KEY = "re_test";
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ id: "m1" }), { status: 200 })));
});

describe("POST /api/create-order", () => {
  it("rejects the legacy card_success call without a signed quote", async () => {
    const res = await call({ paymentMethod: "card_success", orderId: "WND-1", subtotal: 1, shipping: 0, total: 1, formData });
    expect(res.status).toBe(409);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects a forged quote token", async () => {
    const res = await call({ paymentMethod: "cod", orderId: "WND-1", quoteToken: "a.b", subtotal: 500, shipping: 50, total: 550, formData });
    expect(res.status).toBe(409);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("escapes customer-controlled fields in the confirmation emails", async () => {
    const quoteToken = await signCheckoutQuote(quote, "WND-1");
    const res = await call({
      paymentMethod: "cod",
      orderId: "WND-1",
      quoteToken,
      subtotal: 500,
      shipping: 50,
      total: 550,
      formData,
    });
    expect(res.status).toBe(200);
    const htmls = fetch.mock.calls.map(([, init]) => JSON.parse(init.body).html);
    expect(htmls.length).toBe(2);
    for (const html of htmls) {
      expect(html).not.toContain("<script>");
      expect(html).not.toContain("<img src=x");
      expect(html).not.toContain("<b>Ali</b>");
      expect(html).not.toContain("javascript:");
      expect(html).toContain("&lt;b&gt;Ali&lt;/b&gt;");
    }
  });

  it("links the admin order to the order document id, not the display number", async () => {
    allocateOrderNumber.mockResolvedValueOnce({ orderNumber: 1852, allocated: true });
    const quoteToken = await signCheckoutQuote(quote, "WIND-26570-8H");
    const res = await call({
      paymentMethod: "cod",
      orderId: "WIND-26570-8H",
      quoteToken,
      subtotal: 500,
      shipping: 50,
      total: 550,
      formData,
    });
    expect(res.status).toBe(200);
    const htmls = fetch.mock.calls.map(([, init]) => JSON.parse(init.body).html);
    const adminHtml = htmls.find((html) => html.includes("/admin/orders/"));
    expect(adminHtml).toBeTruthy();
    expect(adminHtml).toContain("/admin/orders/WIND-26570-8H");
    expect(adminHtml).not.toContain("/admin/orders/1852");
    const customerHtml = htmls.find((html) => !html.includes("/admin/orders/"));
    // التصميم المعتمد بيعرض رقم الطلب في شارة «طلب رقم 1852» من غير علامة #.
    expect(customerHtml).toContain("طلب رقم 1852");
    expect(customerHtml).not.toContain("#1852");
  });

  it("keeps the original delivery window when the confirmation is re-sent after midnight", async () => {
    // الطلب: الاثنين ٢١ ديسمبر ٢٣:٥٠ القاهرة. الإرسال/الإعادة: الثلاثاء ٠٠:٢٠.
    assertStoredOrderMatches.mockResolvedValueOnce({ "Created at": "2026-12-21 23:50:00" });
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-21T22:20:00.000Z"));
      const quoteToken = await signCheckoutQuote(quote, "WIND-26570-8H");
      const res = await call({ paymentMethod: "cod", orderId: "WIND-26570-8H", quoteToken, subtotal: 500, shipping: 50, total: 550, formData });
      expect(res.status).toBe(200);
      const customerHtml = fetch.mock.calls.map(([, init]) => JSON.parse(init.body).html)
        .find((html) => !html.includes("/admin/orders/"));
      expect(customerHtml).toContain("من الأربعاء، 23 ديسمبر إلى الأحد، 27 ديسمبر");
      expect(customerHtml).not.toContain("الخميس، 24 ديسمبر");
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects before sending when the stored order does not match the request", async () => {
    const { OrderStoreError } = await import("@/lib/serverOrderStore");
    assertStoredOrderMatches.mockRejectedValueOnce(new OrderStoreError("ORDER_STATE_MISMATCH", 409));
    const quoteToken = await signCheckoutQuote(quote, "WND-5");
    const res = await call({
      paymentMethod: "cod",
      orderId: "WND-5",
      quoteToken,
      subtotal: 500,
      shipping: 50,
      total: 550,
      formData,
    });
    expect(res.status).toBe(409);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("unpaid card_success is rejected before any email", async () => {
    const quoteToken = await signCheckoutQuote(quote, "WND-2");
    const res = await call({
      paymentMethod: "card_success",
      orderId: "WND-2",
      quoteToken,
      subtotal: 500,
      shipping: 50,
      total: 550,
      formData,
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "PAYMENT_NOT_CONFIRMED" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("paid card_success sends both emails once but skips the admin push (webhook already pushed)", async () => {
    verifyLegacyCardPaid.mockResolvedValue({ paid: true, quote });
    const quoteToken = await signCheckoutQuote(quote, "WND-2");
    const res = await call({
      paymentMethod: "card_success",
      orderId: "WND-2",
      quoteToken,
      subtotal: 500,
      shipping: 50,
      total: 550,
      formData,
    });
    expect(res.status).toBe(200);
    const emails = fetch.mock.calls.filter(([url]) => String(url).includes("resend.com"));
    expect(emails.length).toBe(2);
    expect(sendNewOrderNotification).not.toHaveBeenCalled();
  });

  it("paid card_success replay does not send a second email", async () => {
    verifyLegacyCardPaid.mockResolvedValue({ paid: true, quote });
    const quoteToken = await signCheckoutQuote(quote, "WND-4");
    const body = {
      paymentMethod: "card_success",
      orderId: "WND-4",
      quoteToken,
      subtotal: 500,
      shipping: 50,
      total: 550,
      formData,
    };
    const first = await call(body);
    expect(first.status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(2);
    fetch.mockClear();
    const second = await call(body);
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ success: true, alreadySent: true });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("cod still sends the admin push exactly once", async () => {
    const quoteToken = await signCheckoutQuote(quote, "WND-3");
    const res = await call({
      paymentMethod: "cod",
      orderId: "WND-3",
      quoteToken,
      subtotal: 500,
      shipping: 50,
      total: 550,
      formData,
    });
    expect(res.status).toBe(200);
    expect(sendNewOrderNotification).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/create-order WhatsApp auto-send", () => {
  const codBody = (orderId, quoteToken) => ({
    paymentMethod: "cod",
    orderId,
    quoteToken,
    subtotal: 500,
    shipping: 50,
    total: 550,
    formData,
  });

  function graphCalls() {
    return fetch.mock.calls.filter(([url]) =>
      String(url).includes("graph.facebook.com"),
    );
  }

  beforeEach(() => {
    vi.stubEnv("WHATSAPP_ACCESS_TOKEN", "test-token");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) => {
        if (String(url).includes("graph.facebook.com")) {
          return new Response(
            JSON.stringify({ messages: [{ id: "wamid.auto-1" }] }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ id: "m1" }), { status: 200 });
      }),
    );
    assertStoredOrderMatches.mockResolvedValue({
      Phone: "01001234567",
      isTest: false,
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("cod sends the Arabic confirmation template once and records wamid -> order", async () => {
    const quoteToken = await signCheckoutQuote(quote, "WND-10");
    const res = await call(codBody("WND-10", quoteToken));
    expect(res.status).toBe(200);
    expect(graphCalls()).toHaveLength(1);
    const [url, init] = graphCalls()[0];
    expect(url).toContain("/1506822452515307/messages");
    expect(JSON.parse(init.body)).toEqual({
      messaging_product: "whatsapp",
      to: "201001234567",
      type: "template",
      template: {
        name: "wind_order_confirmation_ar_v2",
        language: { code: "ar" },
        components: [
          {
            type: "body",
            parameters: [
              { type: "text", text: "WND-10" },
              { type: "text", text: "550" },
            ],
          },
        ],
      },
    });
    expect(firestoreAdminSet).toHaveBeenCalledWith(
      "whatsappConfirmations",
      "wamid.auto-1",
      expect.objectContaining({
        orderId: "WND-10",
        orderNumber: "WND-10",
        phone: "201001234567",
        template: "wind_order_confirmation_ar_v2",
      }),
    );
  });

  it("a test order never triggers a send", async () => {
    assertStoredOrderMatches.mockResolvedValue({
      Phone: "01001234567",
      isTest: true,
    });
    const quoteToken = await signCheckoutQuote(quote, "WND-11");
    const res = await call(codBody("WND-11", quoteToken));
    expect(res.status).toBe(200);
    expect(graphCalls()).toHaveLength(0);
    expect(firestoreAdminSet).not.toHaveBeenCalled();
  });

  it("an invalid phone never triggers a send", async () => {
    assertStoredOrderMatches.mockResolvedValue({ Phone: "123" });
    const quoteToken = await signCheckoutQuote(quote, "WND-12");
    const res = await call(codBody("WND-12", quoteToken));
    expect(res.status).toBe(200);
    expect(graphCalls()).toHaveLength(0);
  });

  it("sends in the background when a Worker context exists, so checkout never waits on Meta", async () => {
    let releaseMeta;
    const metaGate = new Promise((resolve) => {
      releaseMeta = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) => {
        if (String(url).includes("graph.facebook.com")) {
          await metaGate;
          return new Response(
            JSON.stringify({ messages: [{ id: "wamid.auto-bg" }] }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ id: "m1" }), { status: 200 });
      }),
    );
    const waitUntil = vi.fn();
    workerCtx.current = { ctx: { waitUntil } };
    try {
      const quoteToken = await signCheckoutQuote(quote, "WND-20");
      const res = await call(codBody("WND-20", quoteToken));
      // الرد رجع والميتا لسه ما ردّتش: الإرسال بره مسار الرد.
      expect(res.status).toBe(200);
      expect(waitUntil).toHaveBeenCalledTimes(1);
      expect(firestoreAdminSet).not.toHaveBeenCalled();
      releaseMeta();
      await waitUntil.mock.calls[0][0];
      expect(firestoreAdminSet).toHaveBeenCalledWith(
        "whatsappConfirmations",
        "wamid.auto-bg",
        expect.objectContaining({ orderId: "WND-20" }),
      );
    } finally {
      workerCtx.current = null;
    }
  });

  it("uses the order's display number, not the document id", async () => {
    assertStoredOrderMatches.mockResolvedValue({
      Phone: "01001234567",
      "Order Number": 1003,
    });
    const quoteToken = await signCheckoutQuote(quote, "WND-21");
    expect((await call(codBody("WND-21", quoteToken))).status).toBe(200);
    const [, init] = graphCalls()[0];
    const body = JSON.parse(init.body);
    expect(body.template.components[0].parameters[0].text).toBe("1003");
    expect(firestoreAdminSet).toHaveBeenCalledWith(
      "whatsappConfirmations",
      "wamid.auto-1",
      expect.objectContaining({ orderNumber: "1003", orderId: "WND-21" }),
    );
  });

  it("a second call for the same order does not resend", async () => {
    const quoteToken = await signCheckoutQuote(quote, "WND-13");
    expect((await call(codBody("WND-13", quoteToken))).status).toBe(200);
    expect((await call(codBody("WND-13", quoteToken))).status).toBe(200);
    expect(graphCalls()).toHaveLength(1);
  });

  it("paid card_success also triggers the send", async () => {
    verifyLegacyCardPaid.mockResolvedValue({ paid: true, quote });
    const quoteToken = await signCheckoutQuote(quote, "WND-14");
    const res = await call({
      paymentMethod: "card_success",
      orderId: "WND-14",
      quoteToken,
      subtotal: 500,
      shipping: 50,
      total: 550,
      formData,
    });
    expect(res.status).toBe(200);
    expect(graphCalls()).toHaveLength(1);
  });

  it("allocates the order number for a COD order and uses it everywhere", async () => {
    allocateOrderNumber.mockResolvedValueOnce({ orderNumber: 1851, allocated: true });
    const quoteToken = await signCheckoutQuote(quote, "WND-20");
    const res = await call({
      paymentMethod: "cod",
      orderId: "WND-20",
      quoteToken,
      subtotal: 500,
      shipping: 50,
      total: 550,
      formData,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ data: { orderNumber: 1851 } });
    expect(allocateOrderNumber).toHaveBeenCalledWith("WND-20");
    const emails = fetch.mock.calls.map(([, init]) => JSON.parse(init.body));
    expect(
      emails.some(
        (email) =>
          String(email.subject || "").includes("1851") ||
          String(email.html || "").includes("1851"),
      ),
    ).toBe(true);
    expect(sendNewOrderNotification).toHaveBeenCalledWith(
      expect.objectContaining({ orderId: "WND-20" }),
    );
  });

  it("a test order confirms without taking a number from the real sequence", async () => {
    assertStoredOrderMatches.mockResolvedValue({
      Phone: "01001234567",
      isTest: true,
      "Payment Method": "cod",
      "Financial Status": "pending",
    });
    const quoteToken = await signCheckoutQuote(quote, "WND-24");
    const res = await call({
      paymentMethod: "cod",
      orderId: "WND-24",
      quoteToken,
      subtotal: 500,
      shipping: 50,
      total: 550,
      formData,
    });
    expect(res.status).toBe(200);
    expect(allocateOrderNumber).not.toHaveBeenCalled();
    expect(await res.json()).toMatchObject({ data: { orderNumber: "WND-24" } });
  });

  it("a card order that has not paid yet never allocates a number", async () => {
    vi.stubEnv("KASHIER_MERCHANT_ID", "MID123");
    vi.stubEnv("KASHIER_API_KEY", "test-kashier-key");
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "https://windeg.com");
    assertStoredOrderMatches.mockResolvedValue({
      Phone: "01001234567",
      isTest: false,
      "Payment Method": "card",
      "Financial Status": "pending_payment",
    });
    const quoteToken = await signCheckoutQuote(quote, "WND-21");
    const res = await call({
      paymentMethod: "card",
      orderId: "WND-21",
      quoteToken,
      amount: 550,
      subtotal: 500,
      shipping: 50,
      total: 550,
      formData,
    });
    expect(res.status).toBe(200);
    expect(allocateOrderNumber).not.toHaveBeenCalled();
  });

  it("an unpaid card_success never allocates a number", async () => {
    verifyLegacyCardPaid.mockResolvedValueOnce({ paid: false, reason: "NOT_PAID" });
    const quoteToken = await signCheckoutQuote(quote, "WND-22");
    const res = await call({
      paymentMethod: "card_success",
      orderId: "WND-22",
      quoteToken,
      subtotal: 500,
      shipping: 50,
      total: 550,
      formData,
    });
    expect(res.status).not.toBe(200);
    expect(allocateOrderNumber).not.toHaveBeenCalled();
  });

  it("a failed allocation still confirms the order with the number it already has", async () => {
    assertStoredOrderMatches.mockResolvedValue({
      Phone: "01001234567",
      "Order Number": 1003,
    });
    allocateOrderNumber.mockRejectedValueOnce(new Error("firestore down"));
    const quoteToken = await signCheckoutQuote(quote, "WND-23");
    const res = await call({
      paymentMethod: "cod",
      orderId: "WND-23",
      quoteToken,
      subtotal: 500,
      shipping: 50,
      total: 550,
      formData,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ data: { orderNumber: "1003" } });
  });

  it("the card iframe path sends nothing (no payment yet)", async () => {
    vi.stubEnv("KASHIER_MERCHANT_ID", "MID123");
    vi.stubEnv("KASHIER_API_KEY", "test-kashier-key");
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "https://windeg.com");
    // A card checkout's stored order is method card / pending_payment.
    assertStoredOrderMatches.mockResolvedValue({
      Phone: "01001234567",
      isTest: false,
      "Payment Method": "card",
      "Financial Status": "pending_payment",
    });
    const quoteToken = await signCheckoutQuote(quote, "WND-15");
    const res = await call({
      paymentMethod: "card",
      orderId: "WND-15",
      quoteToken,
      amount: 550,
      subtotal: 500,
      shipping: 50,
      total: 550,
      formData,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true });
    expect(graphCalls()).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
  });
});
