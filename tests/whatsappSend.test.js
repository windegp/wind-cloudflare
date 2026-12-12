// Tests for src/lib/whatsappSend.js — the shared Meta send helper,
// the auto-send flow, the approved auto-reply texts, and the KV
// once-only claims. Meta is fully mocked: no real WhatsApp send, no
// token value anywhere (the tests use a fake "test-token" string).
import { beforeEach, describe, expect, it, vi } from "vitest";

const kvState = vi.hoisted(() => ({ store: new Map() }));

const mocks = vi.hoisted(() => ({
  firestoreAdminSet: vi.fn(),
}));

vi.mock("@/lib/firestoreAdmin", () => ({
  firestoreAdminSet: mocks.firestoreAdminSet,
}));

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

import {
  STAFF_FOLLOWUP_TEXT,
  buildAutoReplyText,
  claimWhatsappAutoConfirm,
  claimWhatsappAutoReply,
  detectAutoReplyLanguage,
  displayOrderNumber,
  formatBareTotal,
  releaseWhatsappAutoReply,
  sendOrderConfirmationWhatsApp,
  sendWhatsAppTemplate,
  sendWhatsAppText,
  whatsAppAddress,
} from "@/lib/whatsappSend";

const META_OK = { messages: [{ id: "wamid.sent-1" }] };

function stubMetaFetch(body = META_OK, status = 200) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(body), { status })),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  kvState.store.clear();
  vi.stubEnv("WHATSAPP_ACCESS_TOKEN", "test-token");
  mocks.firestoreAdminSet.mockResolvedValue({});
  stubMetaFetch();
});

describe("buildAutoReplyText (approved Vesper-style texts, verbatim)", () => {
  it("confirms in English", () => {
    expect(
      buildAutoReplyText({
        intent: "confirm",
        language: "en",
        orderNumber: "WIND-1",
      }),
    ).toBe(
      "*Order Confirmed!*\nYour order #WIND-1 from WIND Shopping is confirmed ✅\nThank you for your trust",
    );
  });

  it("confirms in Arabic (literal translation)", () => {
    expect(
      buildAutoReplyText({
        intent: "confirm",
        language: "ar",
        orderNumber: "WIND-1",
      }),
    ).toBe(
      "*تم تأكيد الطلب!*\nطلبك رقم #WIND-1 من WIND Shopping تم تأكيده ✅\nشكراً لثقتك",
    );
  });

  it("cancels in English", () => {
    expect(
      buildAutoReplyText({
        intent: "cancel",
        language: "en",
        orderNumber: "WIND-1",
      }),
    ).toBe(
      "*Order Cancelled!*\nYour order #WIND-1 from WIND Shopping is cancelled ✅\nThank you for letting us know",
    );
  });

  it("cancels in Arabic (literal translation)", () => {
    expect(
      buildAutoReplyText({
        intent: "cancel",
        language: "ar",
        orderNumber: "WIND-1",
      }),
    ).toBe(
      "*تم إلغاء الطلب!*\nطلبك رقم #WIND-1 من WIND Shopping تم إلغاؤه ✅\nشكراً لإبلاغنا",
    );
  });

  it("refuses an unknown intent", () => {
    expect(
      buildAutoReplyText({
        intent: "reschedule",
        language: "ar",
        orderNumber: "WIND-1",
      }),
    ).toBeNull();
    expect(buildAutoReplyText({ language: "ar", orderNumber: "WIND-1" })).toBeNull();
  });

  it("sends the same text without a number when there is none", () => {
    // ممنوع معرّف مستند كرقم: النص بيتبعت بدون رقم بدل ما نخترع واحد.
    expect(
      buildAutoReplyText({ intent: "confirm", language: "ar", orderNumber: " " }),
    ).toBe("*تم تأكيد الطلب!*\nطلبك من WIND Shopping تم تأكيده ✅\nشكراً لثقتك");
    expect(buildAutoReplyText({ intent: "confirm", language: "ar" })).toBe(
      "*تم تأكيد الطلب!*\nطلبك من WIND Shopping تم تأكيده ✅\nشكراً لثقتك",
    );
    expect(buildAutoReplyText({ intent: "confirm", language: "en" })).toBe(
      "*Order Confirmed!*\nYour order from WIND Shopping is confirmed ✅\nThank you for your trust",
    );
    expect(buildAutoReplyText({ intent: "cancel", language: "ar" })).toBe(
      "*تم إلغاء الطلب!*\nطلبك من WIND Shopping تم إلغاؤه ✅\nشكراً لإبلاغنا",
    );
    expect(buildAutoReplyText({ intent: "cancel", language: "en" })).toBe(
      "*Order Cancelled!*\nYour order from WIND Shopping is cancelled ✅\nThank you for letting us know",
    );
  });

  it("keeps the approved formal follow-up text", () => {
    expect(STAFF_FOLLOWUP_TEXT.ar).toBe(
      "تم استلام طلب الإلغاء، وسيتواصل معك فريقنا للتأكيد.",
    );
    expect(STAFF_FOLLOWUP_TEXT.en).toBe(
      "We received your cancellation request — our team will contact you to confirm.",
    );
  });

  it("defaults an unknown language to Arabic", () => {
    expect(
      buildAutoReplyText({
        intent: "confirm",
        language: "fr",
        orderNumber: "WIND-1",
      }),
    ).toContain("تم تأكيد الطلب!");
  });
});

describe("detectAutoReplyLanguage", () => {
  it("English buttons -> en, Arabic buttons -> ar", () => {
    expect(detectAutoReplyLanguage({ buttonId: "Confirm" })).toBe("en");
    expect(detectAutoReplyLanguage({ buttonId: "Cancel" })).toBe("en");
    expect(detectAutoReplyLanguage({ buttonId: "تأكيد" })).toBe("ar");
    expect(detectAutoReplyLanguage({ buttonId: "إلغاء" })).toBe("ar");
  });

  it("digit replies -> ar, anything else -> ar", () => {
    expect(detectAutoReplyLanguage({ text: "1" })).toBe("ar");
    expect(detectAutoReplyLanguage({ text: "2" })).toBe("ar");
    expect(detectAutoReplyLanguage({ text: "hello" })).toBe("ar");
    expect(detectAutoReplyLanguage({})).toBe("ar");
  });
});

describe("formatBareTotal", () => {
  it("sends the total bare (template supplies the currency)", () => {
    expect(formatBareTotal(1855)).toBe("1855");
    expect(formatBareTotal("742")).toBe("742");
    expect(formatBareTotal(1855.5)).toBe("1855.5");
    expect(formatBareTotal("abc")).toBeNull();
    expect(formatBareTotal(undefined)).toBeNull();
  });
});

describe("once-only claims", () => {
  it("auto-confirm claim passes once per order", async () => {
    expect(await claimWhatsappAutoConfirm("WIND-1")).toBe(true);
    expect(await claimWhatsappAutoConfirm("WIND-1")).toBe(false);
    expect(await claimWhatsappAutoConfirm("WIND-2")).toBe(true);
    expect(await claimWhatsappAutoConfirm("")).toBe(false);
  });

  it("the auto-reply claim is per (order, intent) and taken before the send", async () => {
    // الحجز بيتم قبل نداء Meta، فالتوصيل التاني لنفس الضغطة بيرجع false.
    expect(await claimWhatsappAutoReply("WIND-1", "confirm")).toBe(true);
    expect(await claimWhatsappAutoReply("WIND-1", "confirm")).toBe(false);
    expect(await claimWhatsappAutoReply("WIND-1", "cancel")).toBe(true);
    expect(await claimWhatsappAutoReply("WIND-1", "cancel")).toBe(false);
    expect(await claimWhatsappAutoReply("WIND-1", "reschedule")).toBe(false);
    expect(await claimWhatsappAutoReply("", "confirm")).toBe(false);
  });

  it("releasing the auto-reply claim lets a retry through", async () => {
    expect(await claimWhatsappAutoReply("WIND-2", "confirm")).toBe(true);
    await releaseWhatsappAutoReply("WIND-2", "confirm");
    expect(await claimWhatsappAutoReply("WIND-2", "confirm")).toBe(true);
  });

  it("claims fail open when KV is unavailable", async () => {
    const { getKV } = await import("@/lib/kv-cache");
    getKV.mockResolvedValueOnce(null);
    expect(await claimWhatsappAutoConfirm("WIND-9")).toBe(true);
    getKV.mockResolvedValueOnce(null);
    expect(await claimWhatsappAutoReply("WIND-9", "confirm")).toBe(true);
  });
});

describe("sendWhatsAppTemplate / sendWhatsAppText", () => {
  it("sends a template with the right Meta payload", async () => {
    const res = await sendWhatsAppTemplate({
      to: "01001234567",
      template: "wind_order_confirmation_ar_v2",
      language: "ar",
      parameters: ["WIND-1", "550"],
    });
    expect(res).toEqual({ ok: true, wamid: "wamid.sent-1" });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toContain("/1506822452515307/messages");
    expect(init.headers.Authorization).toBe("Bearer test-token");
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
              { type: "text", text: "WIND-1" },
              { type: "text", text: "550" },
            ],
          },
        ],
      },
    });
  });

  it("sends plain text without preview", async () => {
    const res = await sendWhatsAppText({
      to: "+201001234567",
      body: "hello",
    });
    expect(res.ok).toBe(true);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
      messaging_product: "whatsapp",
      to: "201001234567",
      type: "text",
      text: { preview_url: false, body: "hello" },
    });
  });

  it("skips without a token and never calls Meta", async () => {
    vi.stubEnv("WHATSAPP_ACCESS_TOKEN", "");
    expect(
      await sendWhatsAppText({ to: "01001234567", body: "hi" }),
    ).toEqual({ ok: false, error: "whatsapp_not_configured" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects an invalid phone before Meta", async () => {
    expect(
      await sendWhatsAppText({ to: "not-a-phone", body: "hi" }),
    ).toEqual({ ok: false, error: "invalid_phone" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("passes the Meta error code through and reports a bad response", async () => {
    stubMetaFetch({ error: { code: 131047, message: "x" } }, 400);
    const res = await sendWhatsAppText({ to: "01001234567", body: "hi" });
    expect(res).toEqual({
      ok: false,
      error: "meta_error",
      metaCode: 131047,
      status: 400,
    });
    stubMetaFetch({ unexpected: true });
    expect(
      await sendWhatsAppText({ to: "01001234567", body: "hi" }),
    ).toEqual({ ok: false, error: "meta_bad_response" });
  });
});

describe("sendOrderConfirmationWhatsApp (auto-send)", () => {
  const base = {
    orderId: "WIND-1",
    orderNumber: "WIND-1",
    total: 550,
    phone: "01001234567",
    isTest: false,
  };

  it("sends the Arabic template once and records wamid -> order", async () => {
    const res = await sendOrderConfirmationWhatsApp(base);
    expect(res).toEqual({ ok: true, wamid: "wamid.sent-1" });
    expect(fetch).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(fetch.mock.calls[0][1].body);
    expect(payload.template.name).toBe("wind_order_confirmation_ar_v2");
    expect(payload.template.language).toEqual({ code: "ar" });
    expect(payload.template.components).toEqual([
      {
        type: "body",
        parameters: [
          { type: "text", text: "WIND-1" },
          { type: "text", text: "550" },
        ],
      },
    ]);
    expect(mocks.firestoreAdminSet).toHaveBeenCalledTimes(1);
    expect(mocks.firestoreAdminSet).toHaveBeenCalledWith(
      "whatsappConfirmations",
      "wamid.sent-1",
      expect.objectContaining({
        orderId: "WIND-1",
        orderNumber: "WIND-1",
        phone: "201001234567",
        template: "wind_order_confirmation_ar_v2",
      }),
    );
  });

  it("never sends for a test order", async () => {
    const res = await sendOrderConfirmationWhatsApp({
      ...base,
      isTest: true,
    });
    expect(res).toEqual({ ok: false, skipped: "test_order" });
    expect(fetch).not.toHaveBeenCalled();
    expect(mocks.firestoreAdminSet).not.toHaveBeenCalled();
  });

  it("never sends with an invalid phone or an invalid total", async () => {
    expect(
      await sendOrderConfirmationWhatsApp({ ...base, phone: "123" }),
    ).toEqual({ ok: false, skipped: "invalid_phone" });
    expect(
      await sendOrderConfirmationWhatsApp({ ...base, total: "abc" }),
    ).toEqual({ ok: false, skipped: "invalid_total" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sends at most once per order", async () => {
    await sendOrderConfirmationWhatsApp(base);
    const second = await sendOrderConfirmationWhatsApp(base);
    expect(second).toEqual({ ok: false, skipped: "already_sent" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("releases the claim on a Meta failure so a retry can send", async () => {
    // One-time failure on the SAME fetch mock (re-stubbing would
    // reset the call count, so queue the failure instead).
    fetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 132000, message: "x" } }), {
        status: 400,
      }),
    );
    const failed = await sendOrderConfirmationWhatsApp(base);
    expect(failed.ok).toBe(false);
    expect(failed.error).toBe("meta_error");
    const retried = await sendOrderConfirmationWhatsApp(base);
    expect(retried).toEqual({ ok: true, wamid: "wamid.sent-1" });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("skips quietly without a token and never throws", async () => {
    vi.stubEnv("WHATSAPP_ACCESS_TOKEN", "");
    const res = await sendOrderConfirmationWhatsApp(base);
    expect(res).toEqual({ ok: false, skipped: "not_configured" });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("displayOrderNumber", () => {
  it("prefers the order's own display number (imported orders)", () => {
    expect(displayOrderNumber({ "Order Number": 1003 })).toBe("1003");
    expect(displayOrderNumber({ orderNumber: 1004 })).toBe("1004");
  });

  it("uses the order number the customer sees for WIND orders", () => {
    expect(displayOrderNumber({ orderId: "WIND-1754123456" })).toBe(
      "WIND-1754123456",
    );
    expect(displayOrderNumber({ orderId: "WND-10" })).toBe("WND-10");
  });

  it("never turns an internal key into an order number", () => {
    expect(displayOrderNumber({ orderId: "gid://shopify/Order/123" })).toBeNull();
    expect(displayOrderNumber({ orderId: "aB3xY9kLmN2pQ7rS8tUv" })).toBeNull();
    expect(displayOrderNumber({})).toBeNull();
    expect(displayOrderNumber(null)).toBeNull();
  });
});

describe("whatsAppAddress", () => {
  it("accepts every shape of the same mobile", () => {
    for (const shape of [
      "01001234567",
      "+201001234567",
      "00201001234567",
      "2001001234567",
      "1001234567",
    ]) {
      expect(whatsAppAddress(shape)).toBe("201001234567");
    }
  });

  it("rejects anything that is not an Egyptian mobile", () => {
    expect(whatsAppAddress("123")).toBeNull();
    expect(whatsAppAddress("not-a-phone")).toBeNull();
    expect(whatsAppAddress("")).toBeNull();
  });
});
