// Tests for GET + POST /api/whatsapp/webhook. The Firestore admin
// store is mocked; the verification handshake, the HMAC signature
// check and the event handling run for real. Signatures are produced
// with the repo's own generateHmacSha256 (the same code the route
// verifies with), so the tests prove the round-trip, not a hardcoded
// digest.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const kvState = vi.hoisted(() => ({ store: new Map() }));

const mocks = vi.hoisted(() => ({
  firestoreAdminSet: vi.fn(),
  firestoreAdminGet: vi.fn(),
  serverOrderStore: {
    get: vi.fn(),
    query: vi.fn(),
    commit: vi.fn(),
  },
}));

vi.mock("@/lib/firestoreAdmin", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    firestoreAdminSet: mocks.firestoreAdminSet,
    firestoreAdminGet: mocks.firestoreAdminGet,
  };
});

// The auto-reply claims use the real claim pattern (direct KV
// get/put), backed here by an in-memory map.
vi.mock("@/lib/kv-cache", () => ({
  getKV: vi.fn(async () => ({
    get: async (key) => kvState.store.get(key) ?? null,
    put: async (key, value) => {
      kvState.store.set(key, value);
    },
    delete: async (key) => {
      kvState.store.delete(key);
    },
  })),
}));

vi.mock("@/lib/serverOrderStore", () => ({
  serverOrderStore: mocks.serverOrderStore,
}));

import { GET, POST } from "@/app/api/whatsapp/webhook/route";
import { generateHmacSha256 } from "@/lib/cryptoFallback";

const VERIFY_TOKEN = "verify-token-value";
const APP_SECRET = "app-secret-value";
const WAMID = "wamid.HBgMMjAxMDU1MzUxNDk0FQIAERgSNzU0MDJGODcyNkIxOTlGNEQ1AA==";
const CONTEXT_WAMID = "wamid.HBgMMjAxMDU1MzUxNDk0FQIAERgSQ0Q5RDg1OEJCREM0QTYzNDdFAA==";

function verifyUrl(overrides = {}) {
  const params = new URLSearchParams({
    "hub.mode": "subscribe",
    "hub.verify_token": VERIFY_TOKEN,
    "hub.challenge": "challenge-123",
    ...overrides,
  });
  return `https://windeg.com/api/whatsapp/webhook?${params}`;
}

async function sign(rawBody, secret = APP_SECRET) {
  return `sha256=${await generateHmacSha256(rawBody, secret)}`;
}

// POSTs are signed by default, like Meta sends them. Pass
// { signature: false } to omit the header, or { signature: "..." }
// to send a specific (e.g. wrong) value.
async function post(body, { raw, signature = "auto" } = {}) {
  const rawBody = raw !== undefined ? raw : JSON.stringify(body);
  const headers = { "Content-Type": "application/json" };
  if (signature === "auto") {
    headers["x-hub-signature-256"] = await sign(rawBody);
  } else if (typeof signature === "string") {
    headers["x-hub-signature-256"] = signature;
  }
  return POST(
    new Request("https://windeg.com/api/whatsapp/webhook", {
      method: "POST",
      headers,
      body: rawBody,
    }),
  );
}

function webhookBody(overrides = {}) {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "1143539221919746",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              messages: [
                {
                  from: "201055351494",
                  id: WAMID,
                  timestamp: "1796728320",
                  type: "button",
                  button: { payload: "Confirm", text: "Confirm" },
                  context: { id: CONTEXT_WAMID },
                },
              ],
              statuses: [{ id: CONTEXT_WAMID, status: "delivered", recipient_id: "201055351494" }],
            },
          },
        ],
      },
    ],
    ...overrides,
  };
}

beforeEach(() => {
  vi.stubEnv("WHATSAPP_VERIFY_TOKEN", VERIFY_TOKEN);
  vi.stubEnv("WHATSAPP_APP_SECRET", APP_SECRET);
  vi.stubEnv("WHATSAPP_ACCESS_TOKEN", "test-token");
  mocks.firestoreAdminSet.mockResolvedValue({});
  mocks.firestoreAdminGet.mockResolvedValue(null);
  mocks.serverOrderStore.get.mockResolvedValue(null);
  mocks.serverOrderStore.query.mockResolvedValue([]);
  mocks.serverOrderStore.commit.mockResolvedValue({});
  kvState.store.clear();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("GET verification handshake", () => {
  it("answers the challenge when the token matches", async () => {
    const res = await GET(new Request(verifyUrl()));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("challenge-123");
  });

  it("rejects a wrong token", async () => {
    const res = await GET(new Request(verifyUrl({ "hub.verify_token": "wrong" })));
    expect(res.status).toBe(403);
  });

  it("rejects a wrong mode and a missing challenge", async () => {
    expect((await GET(new Request(verifyUrl({ "hub.mode": "unsubscribe" })))).status).toBe(403);
    const noChallenge = new URLSearchParams({
      "hub.mode": "subscribe",
      "hub.verify_token": VERIFY_TOKEN,
    });
    expect(
      (await GET(new Request(`https://windeg.com/api/whatsapp/webhook?${noChallenge}`))).status,
    ).toBe(403);
  });

  it("fails closed when the secret is not configured", async () => {
    vi.stubEnv("WHATSAPP_VERIFY_TOKEN", "");
    const res = await GET(new Request(verifyUrl()));
    expect(res.status).toBe(403);
  });
});

describe("POST signature verification", () => {
  it("answers 401 and stores nothing without a signature", async () => {
    const res = await post(webhookBody(), { signature: false });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ ok: false, error: "invalid_signature" });
    expect(mocks.firestoreAdminSet).not.toHaveBeenCalled();
  });

  it("answers 401 on a wrong signature", async () => {
    const wrong = await sign(JSON.stringify(webhookBody()), "other-secret");
    const res = await post(webhookBody(), { signature: wrong });
    expect(res.status).toBe(401);
    expect(mocks.firestoreAdminSet).not.toHaveBeenCalled();
  });

  it("answers 401 on a tampered body (signature made for other bytes)", async () => {
    const body = webhookBody();
    const signature = await sign(JSON.stringify(body));
    body.entry[0].changes[0].value.messages[0].button.text = "Cancel";
    const res = await post(body, { signature });
    expect(res.status).toBe(401);
    expect(mocks.firestoreAdminSet).not.toHaveBeenCalled();
  });

  it("fails closed with 401 when the app secret is not configured", async () => {
    vi.stubEnv("WHATSAPP_APP_SECRET", "");
    const res = await post(webhookBody());
    expect(res.status).toBe(401);
    expect(mocks.firestoreAdminSet).not.toHaveBeenCalled();
  });
});

describe("POST inbound events", () => {
  it("stores a Confirm tap and always answers 200", async () => {
    const res = await post(webhookBody());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const replyWrites = mocks.firestoreAdminSet.mock.calls.filter(
      ([collection]) => collection === "whatsappReplies",
    );
    expect(replyWrites).toHaveLength(1);
    const [collection, docId, record] = replyWrites[0];
    expect(collection).toBe("whatsappReplies");
    expect(docId).toBe(WAMID);
    expect(record).toMatchObject({
      id: WAMID,
      from: "201055351494",
      type: "button",
      buttonText: "Confirm",
      buttonId: "Confirm",
      intent: "confirm",
      contextId: CONTEXT_WAMID,
    });
  });

  it("stores a free-form text message and persists its status", async () => {
    const body = webhookBody();
    body.entry[0].changes[0].value.messages = [
      {
        from: "201001234567",
        id: "wamid.text1",
        timestamp: "1796728400",
        type: "text",
        text: { body: "أكدت الطلب" },
      },
    ];
    const res = await post(body);
    expect(res.status).toBe(200);
    const replyWrites = mocks.firestoreAdminSet.mock.calls.filter(
      ([collection]) => collection === "whatsappReplies",
    );
    expect(replyWrites).toHaveLength(1);
    const [, , record] = replyWrites[0];
    expect(record).toMatchObject({ type: "text", text: "أكدت الطلب", buttonText: null, intent: null });
    const statusWrites = mocks.firestoreAdminSet.mock.calls.filter(
      ([collection]) => collection === "whatsappStatuses",
    );
    expect(statusWrites).toHaveLength(1);
    expect(statusWrites[0][1]).toBe(CONTEXT_WAMID);
    expect(statusWrites[0][2]).toMatchObject({ status: "delivered", to: "201055351494" });
  });

  it("stores a status-only event in whatsappStatuses without a reply", async () => {
    const body = webhookBody();
    body.entry[0].changes[0].value.messages = undefined;
    const res = await post(body);
    expect(res.status).toBe(200);
    const replyWrites = mocks.firestoreAdminSet.mock.calls.filter(
      ([collection]) => collection === "whatsappReplies",
    );
    expect(replyWrites).toHaveLength(0);
    const statusWrites = mocks.firestoreAdminSet.mock.calls.filter(
      ([collection]) => collection === "whatsappStatuses",
    );
    expect(statusWrites).toHaveLength(1);
    expect(statusWrites[0][2]).toMatchObject({ status: "delivered" });
  });

  it("answers 200 on signed invalid JSON", async () => {
    const res = await post(null, { raw: "{not json" });
    expect(res.status).toBe(200);
    expect(mocks.firestoreAdminSet).not.toHaveBeenCalled();
  });

  it("still answers 200 when the Firestore write fails", async () => {
    mocks.firestoreAdminSet.mockRejectedValueOnce(new Error("FIREBASE_PROJECT_ID env var missing"));
    const res = await post(webhookBody());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("falls back to a synthetic doc id when the message has no id", async () => {
    const body = webhookBody();
    delete body.entry[0].changes[0].value.messages[0].id;
    const res = await post(body);
    expect(res.status).toBe(200);
    const replyWrites = mocks.firestoreAdminSet.mock.calls.filter(
      ([collection]) => collection === "whatsappReplies",
    );
    const [, docId] = replyWrites[0];
    expect(docId).toMatch(/^no-id-\d+-[a-z0-9]+$/);
  });
});

describe("POST auto-reply / auto-cancel", () => {
  const CUSTOMER_PHONE = "201001234567";
  const ORDER_ID = "WIND-9";
  const TEMPLATE_WAMID = "wamid.template-9";

  // A Confirm tap from a real customer (not the test phone), answering
  // the template message wamid.template-9.
  function autoReplyBody(messageOverrides = {}) {
    return {
      object: "whatsapp_business_account",
      entry: [
        {
          id: "1143539221919746",
          changes: [
            {
              field: "messages",
              value: {
                messaging_product: "whatsapp",
                messages: [
                  {
                    from: CUSTOMER_PHONE,
                    id: "wamid.reply-9",
                    timestamp: "1796728320",
                    type: "button",
                    button: { payload: "Confirm", text: "Confirm" },
                    context: { id: TEMPLATE_WAMID },
                    ...messageOverrides,
                  },
                ],
              },
            },
          ],
        },
      ],
    };
  }

  // The wamid -> order record the auto-send wrote at send time.
  function linkRecord(orderId = ORDER_ID) {
    return {
      name: `projects/p/databases/(default)/documents/whatsappConfirmations/${TEMPLATE_WAMID}`,
      fields: {
        orderId: { stringValue: orderId },
        orderNumber: { stringValue: orderId },
      },
    };
  }

  function orderDoc(overrides = {}) {
    return {
      data: {
        "Fulfillment Status": "unfulfilled",
        data_source: "WIND_Web",
        isTest: false,
        Phone: "01001234567",
        // غير مدفوع افتراضيًا: كاش عند الاستلام لسه متأكدش.
        "Payment Method": "cod",
        "Financial Status": "pending",
        ...overrides,
      },
      version: "v1",
    };
  }

  function linkOrder(docOverrides = {}) {
    mocks.firestoreAdminGet.mockResolvedValue(linkRecord());
    mocks.serverOrderStore.get.mockResolvedValue(orderDoc(docOverrides));
  }

  function sentTextBodies() {
    return fetch.mock.calls
      .map(([, init]) => JSON.parse(init.body))
      .filter((body) => body.type === "text")
      .map((body) => body.text.body);
  }

  function sentWrites() {
    return mocks.firestoreAdminSet.mock.calls.filter(
      ([collection]) => collection === "whatsappSent",
    );
  }

  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ messages: [{ id: "wamid.auto-9" }] }), {
          status: 200,
        }),
      ),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends the English confirm text for a linked Confirm tap and stores it as an outgoing bubble", async () => {
    linkOrder();
    const res = await post(autoReplyBody());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(sentTextBodies()).toEqual([
      "*Order Confirmed!*\nYour order #WIND-9 from WIND Shopping is confirmed ✅\nThank you for your trust",
    ]);
    expect(sentWrites()).toHaveLength(1);
    expect(sentWrites()[0][1]).toBe("wamid.auto-9");
    expect(sentWrites()[0][2]).toMatchObject({
      to: CUSTOMER_PHONE,
      sentBy: "auto",
      conversationId: "wamid.reply-9",
    });
  });

  it("sends the Arabic confirm text for a تأكيد tap", async () => {
    linkOrder();
    const res = await post(
      autoReplyBody({ button: { payload: "تأكيد", text: "تأكيد" } }),
    );
    expect(res.status).toBe(200);
    expect(sentTextBodies()).toEqual([
      "*تم تأكيد الطلب!*\nطلبك رقم #WIND-9 من WIND Shopping تم تأكيده ✅\nشكراً لثقتك",
    ]);
  });

  it("digit 1 resolves the order by phone and replies in Arabic", async () => {
    mocks.serverOrderStore.query.mockResolvedValue([
      { id: ORDER_ID, data: { Phone: "01001234567" } },
    ]);
    mocks.serverOrderStore.get.mockResolvedValue(orderDoc());
    const body = autoReplyBody({
      type: "text",
      text: { body: "1" },
    });
    delete body.entry[0].changes[0].value.messages[0].button;
    delete body.entry[0].changes[0].value.messages[0].context;
    const res = await post(body);
    expect(res.status).toBe(200);
    expect(mocks.firestoreAdminGet).not.toHaveBeenCalled();
    expect(sentTextBodies()).toEqual([
      "*تم تأكيد الطلب!*\nطلبك رقم #WIND-9 من WIND Shopping تم تأكيده ✅\nشكراً لثقتك",
    ]);
  });

  it("cancel on a cancellable order cancels it and sends the cancelled text", async () => {
    linkOrder();
    const res = await post(
      autoReplyBody({ button: { payload: "Cancel", text: "Cancel" } }),
    );
    expect(res.status).toBe(200);
    expect(mocks.serverOrderStore.commit).toHaveBeenCalledTimes(1);
    expect(mocks.serverOrderStore.commit).toHaveBeenCalledWith([
      {
        collection: "Orders",
        id: ORDER_ID,
        data: { "Fulfillment Status": "cancelled" },
        version: "v1",
        merge: true,
      },
    ]);
    expect(sentTextBodies()).toEqual([
      "*Order Cancelled!*\nYour order #WIND-9 from WIND Shopping is cancelled ✅\nThank you for letting us know",
    ]);
  });

  it("cancels a web order that has no Fulfillment Status at all", async () => {
    // الشيك آوت ما بيكتبش الحقل، فالمستند الحقيقي مش فيه المفتاح خالص.
    linkOrder({ "Fulfillment Status": undefined });
    const res = await post(
      autoReplyBody({ button: { payload: "Cancel", text: "Cancel" } }),
    );
    expect(res.status).toBe(200);
    expect(mocks.serverOrderStore.commit).toHaveBeenCalledTimes(1);
    expect(mocks.serverOrderStore.commit).toHaveBeenCalledWith([
      {
        collection: "Orders",
        id: ORDER_ID,
        data: { "Fulfillment Status": "cancelled" },
        version: "v1",
        merge: true,
      },
    ]);
    expect(sentTextBodies()).toEqual([
      "*Order Cancelled!*\nYour order #WIND-9 from WIND Shopping is cancelled ✅\nThank you for letting us know",
    ]);
  });

  it("still blocks a missing-status order that already went to a shipper", async () => {
    linkOrder({ "Fulfillment Status": undefined, bostaTrackingNumber: "BST-1" });
    const res = await post(
      autoReplyBody({ button: { payload: "Cancel", text: "Cancel" } }),
    );
    expect(res.status).toBe(200);
    expect(mocks.serverOrderStore.commit).not.toHaveBeenCalled();
    expect(sentTextBodies()).toEqual([
      "We received your cancellation request — our team will contact you to confirm.",
    ]);
  });

  it("never auto-cancels a paid order that has no Fulfillment Status", async () => {
    linkOrder({ "Fulfillment Status": undefined, "Financial Status": "paid" });
    const res = await post(
      autoReplyBody({ button: { payload: "Cancel", text: "Cancel" } }),
    );
    expect(res.status).toBe(200);
    expect(mocks.serverOrderStore.commit).not.toHaveBeenCalled();
    expect(sentTextBodies()).toEqual([
      "We received your cancellation request — our team will contact you to confirm.",
    ]);
  });

  it("never auto-cancels a test order that has no Fulfillment Status", async () => {
    linkOrder({ "Fulfillment Status": undefined, isTest: true });
    const res = await post(
      autoReplyBody({ button: { payload: "Cancel", text: "Cancel" } }),
    );
    expect(res.status).toBe(200);
    expect(mocks.serverOrderStore.commit).not.toHaveBeenCalled();
    expect(sentTextBodies()).toEqual([
      "We received your cancellation request — our team will contact you to confirm.",
    ]);
  });

  it("cancel on a shipped order changes nothing and sends the staff follow-up", async () => {
    linkOrder({ "Fulfillment Status": "shipped" });
    const res = await post(
      autoReplyBody({ button: { payload: "Cancel", text: "Cancel" } }),
    );
    expect(res.status).toBe(200);
    expect(mocks.serverOrderStore.commit).not.toHaveBeenCalled();
    expect(sentTextBodies()).toEqual([
      "We received your cancellation request — our team will contact you to confirm.",
    ]);
  });

  it("cancel on a submitted order changes nothing (Magex guard)", async () => {
    linkOrder({ magexShipmentId: "MG123" });
    const res = await post(
      autoReplyBody({ button: { payload: "إلغاء", text: "إلغاء" } }),
    );
    expect(res.status).toBe(200);
    expect(mocks.serverOrderStore.commit).not.toHaveBeenCalled();
    expect(sentTextBodies()).toEqual([
      "تم استلام طلب الإلغاء، وسيتواصل معك فريقنا للتأكيد.",
    ]);
  });

  it("cancel with no linked order sends nothing", async () => {
    const res = await post(autoReplyBody());
    expect(res.status).toBe(200);
    expect(fetch).not.toHaveBeenCalled();
    expect(mocks.serverOrderStore.commit).not.toHaveBeenCalled();
  });

  it("a second Confirm tap for the same order sends nothing", async () => {
    linkOrder();
    expect((await post(autoReplyBody())).status).toBe(200);
    expect((await post(autoReplyBody())).status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("two concurrent deliveries of the same tap send exactly once", async () => {
    // نفس الضغطة توصل مرتين وإحنا لسه مستنيين Meta: التاني لازم يلاقي
    // الحجز ويتخطى الإرسال، فالعميل ما ياخدش النص مرتين.
    linkOrder();
    let releaseFirst;
    const firstSendGate = new Promise((resolve) => {
      releaseFirst = resolve;
    });
    fetch.mockImplementationOnce(async () => {
      await firstSendGate;
      return new Response(
        JSON.stringify({ messages: [{ id: "wamid.auto-9" }] }),
        { status: 200 },
      );
    });

    const firstDelivery = post(autoReplyBody());
    for (let i = 0; i < 100 && fetch.mock.calls.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    expect(fetch).toHaveBeenCalledTimes(1);

    // التوصيل التاني بيوصل والنداء الأول لسه معلّق.
    expect((await post(autoReplyBody())).status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(1);

    releaseFirst();
    expect((await firstDelivery).status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(sentTextBodies()).toHaveLength(1);
    expect(sentWrites()).toHaveLength(1);
  });

  it("replies to the test sender and to test orders, but never auto-cancels a test order", async () => {
    // رقم الاختبار (رقم Islam) بياخد الرد عمدًا حتى نشوف السلوك على الهاتف.
    linkOrder();
    const testSender = webhookBody();
    expect((await post(testSender)).status).toBe(200);
    expect(sentTextBodies()).toHaveLength(1);

    fetch.mockClear();
    mocks.serverOrderStore.commit.mockClear();
    linkOrder({ isTest: true });
    const res = await post(
      autoReplyBody({ button: { payload: "Cancel", text: "Cancel" } }),
    );
    expect(res.status).toBe(200);
    expect(mocks.serverOrderStore.commit).not.toHaveBeenCalled();
    expect(sentTextBodies()).toEqual([
      "We received your cancellation request — our team will contact you to confirm.",
    ]);
  });

  it("never auto-cancels a paid order: follow-up text, order untouched", async () => {
    for (const payment of [
      { "Payment Method": "card", "Financial Status": "paid" },
      { "Payment Method": "instapay", "Financial Status": "paid" },
      { "Payment Method": "cod", "Financial Status": "refunded" },
    ]) {
      fetch.mockClear();
      mocks.serverOrderStore.commit.mockClear();
      kvState.store.clear();
      linkOrder(payment);
      const res = await post(
        autoReplyBody({ button: { payload: "Cancel", text: "Cancel" } }),
      );
      expect(res.status).toBe(200);
      expect(mocks.serverOrderStore.commit).not.toHaveBeenCalled();
      expect(sentTextBodies()).toEqual([
        "We received your cancellation request — our team will contact you to confirm.",
      ]);
    }
  });

  it("treats an unclear payment state as paid", async () => {
    linkOrder({ "Payment Method": "cod", "Financial Status": undefined });
    const res = await post(
      autoReplyBody({ button: { payload: "Cancel", text: "Cancel" } }),
    );
    expect(res.status).toBe(200);
    expect(mocks.serverOrderStore.commit).not.toHaveBeenCalled();
  });

  it("cancels an unpaid InstaPay order", async () => {
    linkOrder({ "Payment Method": "instapay", "Financial Status": "pending" });
    const res = await post(
      autoReplyBody({ button: { payload: "Cancel", text: "Cancel" } }),
    );
    expect(res.status).toBe(200);
    expect(mocks.serverOrderStore.commit).toHaveBeenCalledTimes(1);
    expect(sentTextBodies()).toEqual([
      "*Order Cancelled!*\nYour order #WIND-9 from WIND Shopping is cancelled ✅\nThank you for letting us know",
    ]);
  });

  it("uses the order's own display number, not the document id", async () => {
    // أوردر مستورد: معرّف المستند مختلف عن رقم العرض.
    mocks.firestoreAdminGet.mockResolvedValue(null);
    mocks.serverOrderStore.query.mockResolvedValue([
      {
        id: "shopify-doc-9",
        data: { Phone: "01001234567", "Order Number": 1003 },
      },
    ]);
    mocks.serverOrderStore.get.mockResolvedValue(
      orderDoc({ "Order Number": 1003 }),
    );
    const body = autoReplyBody({ type: "text", text: { body: "1" } });
    delete body.entry[0].changes[0].value.messages[0].button;
    delete body.entry[0].changes[0].value.messages[0].context;
    expect((await post(body)).status).toBe(200);
    expect(sentTextBodies()).toEqual([
      "*تم تأكيد الطلب!*\nطلبك رقم #1003 من WIND Shopping تم تأكيده ✅\nشكراً لثقتك",
    ]);
  });

  it("sends the text without a number when the order has none", async () => {
    mocks.firestoreAdminGet.mockResolvedValue(null);
    mocks.serverOrderStore.query.mockResolvedValue([
      { id: "gid://shopify/Order/9", data: { Phone: "01001234567" } },
    ]);
    mocks.serverOrderStore.get.mockResolvedValue(orderDoc());
    const body = autoReplyBody({ type: "text", text: { body: "1" } });
    delete body.entry[0].changes[0].value.messages[0].button;
    delete body.entry[0].changes[0].value.messages[0].context;
    expect((await post(body)).status).toBe(200);
    expect(sentTextBodies()).toEqual([
      "*تم تأكيد الطلب!*\nطلبك من WIND Shopping تم تأكيده ✅\nشكراً لثقتك",
    ]);
  });

  it("a failed send releases the claim, so a retry sends again", async () => {
    linkOrder();
    fetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 131047 } }), { status: 400 }),
    );
    expect((await post(autoReplyBody())).status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(sentWrites()).toHaveLength(0);

    // إعادة المحاولة مش محجوبة: الحجز اتحرر لما الإرسال فشل.
    expect((await post(autoReplyBody())).status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(sentWrites()).toHaveLength(1);
    expect(sentTextBodies()[1]).toBe(
      "*Order Confirmed!*\nYour order #WIND-9 from WIND Shopping is confirmed ✅\nThank you for your trust",
    );
  });

  it("a retry after a cancelled order whose send failed sends the cancelled text, not the follow-up", async () => {
    linkOrder();
    const cancelTap = () =>
      autoReplyBody({ button: { payload: "Cancel", text: "Cancel" } });

    // المحاولة الأولى: الإلغاء نجح في المتجر، وإرسال Meta فشل.
    fetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 131047 } }), { status: 400 }),
    );
    expect((await post(cancelTap())).status).toBe(200);
    expect(mocks.serverOrderStore.commit).toHaveBeenCalledTimes(1);
    expect(sentWrites()).toHaveLength(0);

    // الأوردر بقى ملغي في المتجر، والمحاولة التانية بتعيد الإرسال.
    mocks.serverOrderStore.get.mockResolvedValue({
      data: { ...orderDoc().data, "Fulfillment Status": "cancelled" },
      version: "v2",
    });
    expect((await post(cancelTap())).status).toBe(200);

    // نص الإلغاء برقم العرض، مفيش نص متابعة، ومفيش إلغاء تاني.
    expect(sentTextBodies().at(-1)).toBe(
      "*Order Cancelled!*\nYour order #WIND-9 from WIND Shopping is cancelled ✅\nThank you for letting us know",
    );
    expect(sentTextBodies()).not.toContain(
      "We received your cancellation request — our team will contact you to confirm.",
    );
    expect(mocks.serverOrderStore.commit).toHaveBeenCalledTimes(1);
  });

  it("still answers 200 when the Meta send fails", async () => {
    linkOrder();
    fetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ error: { code: 131047, message: "window" } }),
        { status: 400 },
      ),
    );
    const res = await post(autoReplyBody());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(sentWrites()).toHaveLength(0);
  });

  it("sends nothing for free text or reschedule", async () => {
    linkOrder();
    const free = autoReplyBody({ type: "text", text: { body: "hello" } });
    delete free.entry[0].changes[0].value.messages[0].button;
    delete free.entry[0].changes[0].value.messages[0].context;
    expect((await post(free)).status).toBe(200);
    const reschedule = autoReplyBody({ type: "text", text: { body: "3" } });
    delete reschedule.entry[0].changes[0].value.messages[0].button;
    delete reschedule.entry[0].changes[0].value.messages[0].context;
    expect((await post(reschedule)).status).toBe(200);
    expect(fetch).not.toHaveBeenCalled();
  });
});
