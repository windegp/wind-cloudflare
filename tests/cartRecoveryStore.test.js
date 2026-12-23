import { beforeEach, describe, expect, it, vi } from "vitest";

const storeMocks = vi.hoisted(() => ({
  get: vi.fn(),
  commit: vi.fn(),
}));

vi.mock("@/lib/serverOrderStore", () => ({
  serverOrderStore: storeMocks,
  OrderStoreError: class OrderStoreError extends Error {
    constructor(code, status = 503) {
      super(code);
      this.code = code;
      this.status = status;
    }
  },
}));

import { abandonedDraftId, buildAbandonedDraft, getCartRecovery, markAbandonedDraftConverted, markAbandonedDraftConvertedQuietly, saveCartRecovery } from "@/lib/cartRecoveryStore";
import { getBrowserCheckoutAttempt } from "@/lib/checkoutAttemptBrowser";
import { OrderStoreError } from "@/lib/serverOrderStore";
import { RECOVERY_WINDOW_MS } from "@/lib/cartRecovery";

const QUOTE = { total: 500, cartItems: [{ id: "P1", qty: 1 }] };

describe("saveCartRecovery", () => {
  beforeEach(() => {
    storeMocks.get.mockReset();
    storeMocks.commit.mockReset();
    storeMocks.commit.mockResolvedValue({});
  });

  it("creates a fresh uuid token for a new order and stores the quote", async () => {
    storeMocks.get.mockResolvedValue(null);

    const token = await saveCartRecovery({
      orderId: "WIND-12345-AB",
      quote: QUOTE,
      now: () => new Date("2026-11-26T10:00:00.000Z"),
    });

    expect(token).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    expect(storeMocks.commit).toHaveBeenCalledTimes(1);
    const writes = storeMocks.commit.mock.calls[0][0];
    expect(writes).toHaveLength(3);
    const byToken = writes.find((write) => write.collection === "WindCartRecovery");
    expect(byToken.id).toBe(token);
    expect(byToken.data.quote).toEqual(QUOTE);
    expect(byToken.data.anchor).toBe("2026-11-26T10:00:00.000Z");
  });

  // commit في serverOrderStore يرفض أي كتابة بدون create أو version
  // (ORDER_PRECONDITION_REQUIRED). ده السبب الحقيقي لفشل الحفظ في الإنتاج.
  it("always sends a create or version precondition with every write", async () => {
    storeMocks.get.mockResolvedValue(null);
    await saveCartRecovery({ orderId: "WIND-12345-AB", quote: QUOTE });
    for (const write of storeMocks.commit.mock.calls[0][0]) {
      expect(Boolean(write.create) || Boolean(write.version)).toBe(true);
    }

    storeMocks.commit.mockClear();
    storeMocks.get
      .mockResolvedValueOnce({ data: { token: "123e4567-e89b-42d3-a456-426614174000" }, version: "v1" })
      .mockResolvedValueOnce({ data: { orderId: "WIND-12345-AB", quote: QUOTE }, version: "v2" })
      .mockResolvedValueOnce({ data: { "Financial Status": "abandoned" }, version: "v3" });
    await saveCartRecovery({ orderId: "WIND-12345-AB", quote: QUOTE });
    const writes = storeMocks.commit.mock.calls[0][0];
    expect(writes[0].version).toBe("v1");
    expect(writes[1].version).toBe("v2");
    expect(writes[2].version).toBe("v3");
    expect(writes.every((write) => !write.create)).toBe(true);
  });

  it("reuses the existing token for the same order so sent links stay valid", async () => {
    const existingToken = "123e4567-e89b-42d3-a456-426614174000";
    storeMocks.get
      .mockResolvedValueOnce({ data: { token: existingToken }, version: "v1" })
      .mockResolvedValueOnce({ data: { orderId: "WIND-12345-AB", quote: QUOTE }, version: "v2" });

    const token = await saveCartRecovery({ orderId: "WIND-12345-AB", quote: QUOTE });

    expect(token).toBe(existingToken);
    const writes = storeMocks.commit.mock.calls[0][0];
    const byToken = writes.find((write) => write.collection === "WindCartRecovery");
    expect(byToken.id).toBe(existingToken);
  });

  it("stores the sanitized prefill contact with the snapshot", async () => {
    storeMocks.get.mockResolvedValue(null);

    await saveCartRecovery({
      orderId: "WIND-12345-AB",
      quote: QUOTE,
      contact: { firstName: "  إسلام ", phone: "01000000001", cardNumber: "4111" },
    });

    const byToken = storeMocks.commit.mock.calls[0][0].find(
      (write) => write.collection === "WindCartRecovery"
    );
    expect(byToken.data.contact).toEqual({ firstName: "إسلام", phone: "01000000001" });
  });

  it("replaces a malformed stored token", async () => {
    storeMocks.get.mockResolvedValue({ data: { token: "not-a-token" } });
    const token = await saveCartRecovery({ orderId: "WIND-12345-AB", quote: QUOTE });
    expect(token).not.toBe("not-a-token");
  });
});

describe("getCartRecovery", () => {
  beforeEach(() => {
    storeMocks.get.mockReset();
  });

  it("rejects malformed tokens without hitting the store", async () => {
    expect(await getCartRecovery("WIND-12345-AB")).toBeNull();
    expect(storeMocks.get).not.toHaveBeenCalled();
  });

  it("returns the recovery with its honoring window", async () => {
    storeMocks.get.mockResolvedValue({
      data: { orderId: "WIND-12345-AB", quote: QUOTE, anchor: "2026-11-26T10:00:00.000Z" },
    });

    const recovery = await getCartRecovery("123e4567-e89b-42d3-a456-426614174000");

    expect(recovery.orderId).toBe("WIND-12345-AB");
    expect(recovery.anchorMs).toBe(Date.parse("2026-11-26T10:00:00.000Z"));
    expect(recovery.expiresAtMs).toBe(Date.parse("2026-11-26T10:00:00.000Z") + RECOVERY_WINDOW_MS);
  });

  it("returns the stored contact for prefill, sanitized", async () => {
    storeMocks.get.mockResolvedValue({
      data: {
        orderId: "WIND-12345-AB",
        quote: QUOTE,
        anchor: "2026-11-26T10:00:00.000Z",
        contact: { firstName: "إسلام", phone: "01000000001", unknown: "drop" },
      },
    });

    const recovery = await getCartRecovery("123e4567-e89b-42d3-a456-426614174000");
    expect(recovery.contact).toEqual({ firstName: "إسلام", phone: "01000000001" });
  });

  it("returns null for missing or incomplete records", async () => {
    storeMocks.get.mockResolvedValue(null);
    expect(await getCartRecovery("123e4567-e89b-42d3-a456-426614174000")).toBeNull();

    storeMocks.get.mockResolvedValue({ data: { orderId: "WIND-1" } });
    expect(await getCartRecovery("123e4567-e89b-42d3-a456-426614174000")).toBeNull();
  });
});

describe("مسودة السلة المتروكة في Orders", () => {
  const ORDER_ID = "WIND-12345-AB";
  const NOW = () => new Date("2026-11-26T10:00:00.000Z");
  const QUOTE_FULL = {
    total: 500, subtotal: 460, shipping: 40,
    lineItems: [{ productTitle: "قميص", quantity: 1, price: 460, selectedSize: "M", selectedColor: "أسود" }],
  };
  const CONTACT = {
    firstName: " إسلام ", lastName: "عبدالحكيم", email: "Islam@Example.com ",
    phone: "01000000001", address: "١٢ شارع", landmark: "أمام المسجد",
    city: "القاهرة", governorate: "القاهرة", postalCode: "11511",
  };

  beforeEach(() => {
    storeMocks.get.mockReset();
    storeMocks.commit.mockReset();
    storeMocks.commit.mockResolvedValue({});
  });

  it("تُكتب مرة واحدة في نفس الـcommit مع الحقول التي يقرأها الأدمن", async () => {
    storeMocks.get.mockResolvedValue(null);

    const token = await saveCartRecovery({ orderId: ORDER_ID, quote: QUOTE_FULL, contact: CONTACT, now: NOW });

    expect(storeMocks.commit).toHaveBeenCalledTimes(1);
    const writes = storeMocks.commit.mock.calls[0][0];
    expect(writes).toHaveLength(3);
    const draft = writes[2];
    expect(draft.collection).toBe("Orders");
    expect(draft.id).toBe(ORDER_ID);
    expect(draft.create).toBe(true);
    expect(draft.data).toMatchObject({
      Name: ORDER_ID,
      "Billing Name": "إسلام عبدالحكيم",
      Email: "islam@example.com",
      Phone: "01000000001",
      "Shipping Address1": "١٢ شارع - أمام المسجد",
      "Shipping City": "القاهرة",
      "Shipping Province": "القاهرة",
      "Shipping Zip": "11511",
      Subtotal: 460,
      Shipping: 40,
      Total: 500,
      Currency: "EGP",
      "Financial Status": "abandoned",
      "Created at": "2026-11-26 12:00:00",
      data_source: "WIND_Web",
      recoveryToken: token,
    });
    expect(draft.data.lineItems).toEqual(QUOTE_FULL.lineItems);
    // اللقطة كما كانت، بلا تغيير في شكلها.
    const snapshot = writes.find((write) => write.collection === "WindCartRecovery");
    expect(snapshot.data.quote).toEqual(QUOTE_FULL);
    expect(snapshot.data.anchor).toBe("2026-11-26T10:00:00.000Z");
  });

  it("إعادة الحفظ لا تمسّ المسودة: التوكن وحده يُحدَّث", async () => {
    const existingToken = "123e4567-e89b-42d3-a456-426614174000";
    storeMocks.get
      .mockResolvedValueOnce({ data: { token: existingToken }, version: "v1" })
      .mockResolvedValueOnce({ data: { orderId: ORDER_ID, quote: QUOTE_FULL }, version: "v2" })
      .mockResolvedValueOnce({ data: { "Financial Status": "abandoned", Total: 999, "Created at": "2026-11-20 09:00:00" }, version: "v9" });

    await saveCartRecovery({ orderId: ORDER_ID, quote: QUOTE_FULL, contact: CONTACT, now: NOW });

    const draft = storeMocks.commit.mock.calls[0][0][2];
    expect(draft.version).toBe("v9");
    expect(draft.merge).toBe(true);
    expect(draft.data).toEqual({ recoveryToken: existingToken });
  });

  it("مستند صار طلبًا حقيقيًا لا يُلمس إطلاقًا", async () => {
    storeMocks.get
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ data: { "Financial Status": "paid", Total: 500 }, version: "v5" });

    await saveCartRecovery({ orderId: ORDER_ID, quote: QUOTE_FULL, contact: CONTACT, now: NOW });

    const writes = storeMocks.commit.mock.calls[0][0];
    expect(writes).toHaveLength(2);
    expect(writes.some((write) => write.collection === "Orders")).toBe(false);
  });

  it("تعارض أثناء الكتابة: لا كتابة نصفية، واللقطة تُحفظ وحدها", async () => {
    storeMocks.get.mockResolvedValue(null);
    storeMocks.commit
      .mockRejectedValueOnce(new OrderStoreError("ORDER_WRITE_CONFLICT", 409))
      .mockResolvedValueOnce({});

    const token = await saveCartRecovery({ orderId: ORDER_ID, quote: QUOTE_FULL, contact: CONTACT, now: NOW });

    expect(token).toMatch(/^[0-9a-f-]{36}$/i);
    expect(storeMocks.commit).toHaveBeenCalledTimes(2);
    const retry = storeMocks.commit.mock.calls[1][0];
    expect(retry).toHaveLength(2);
    expect(retry.some((write) => write.collection === "Orders")).toBe(false);
  });

  it("خطأ غير تعارض: يُرمى كما هو بلا إعادة محاولة", async () => {
    storeMocks.get.mockResolvedValue(null);
    storeMocks.commit.mockRejectedValueOnce(new OrderStoreError("ORDER_STORAGE_UNAVAILABLE", 503));

    await expect(saveCartRecovery({ orderId: ORDER_ID, quote: QUOTE_FULL, contact: CONTACT, now: NOW }))
      .rejects.toMatchObject({ code: "ORDER_STORAGE_UNAVAILABLE" });
    expect(storeMocks.commit).toHaveBeenCalledTimes(1);
  });
});

describe("buildAbandonedDraft", () => {
  it("بلا بيانات تواصل: اسم بديل وبلا رقم طلب", () => {
    const draft = buildAbandonedDraft({
      orderId: "WIND-1", quote: { total: 10 }, contact: {}, createdAt: "2026-11-26 12:00:00",
    });
    expect(draft["Billing Name"]).toBe("عميل محتمل");
    expect(draft["Financial Status"]).toBe("abandoned");
    expect(draft.lineItems).toEqual([]);
    expect(draft["Order Number"]).toBeUndefined();
  });
});

describe("الشيك آوت المؤجّل: مسودة مشتقة لا تلمس رقم المحاولة", () => {
  const CONTACT = { firstName: "إسلام", phone: "01000000001" };
  const QUOTE_FULL = { total: 500, subtotal: 460, shipping: 40, lineItems: [{ productTitle: "قميص", quantity: 1, price: 460 }] };
  const NOW = () => new Date("2026-11-26T10:00:00.000Z");

  function durableAttemptId() {
    const store = new Map();
    const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
    return getBrowserCheckoutAttempt(storage);
  }

  beforeEach(() => {
    storeMocks.get.mockReset();
    storeMocks.commit.mockReset();
    storeMocks.commit.mockResolvedValue({});
  });

  it("رقم المسودة مشتق من رقم المحاولة ولا يساويه", () => {
    const attemptId = durableAttemptId();
    expect(attemptId).toMatch(/^WIND-D-/);
    const draftId = abandonedDraftId(attemptId);
    expect(draftId).toMatch(/^WIND-A-/);
    expect(draftId).not.toBe(attemptId);
    // والواجهة القديمة كما كانت: نفس رقم الطلب.
    expect(abandonedDraftId("WIND-12345-AB")).toBe("WIND-12345-AB");
    expect(abandonedDraftId("")).toBe("");
  });

  it("محاولة مؤجّلة: المسودة تحت WIND-A- ولا كتابة على مستند المحاولة", async () => {
    const attemptId = durableAttemptId();
    storeMocks.get.mockResolvedValue(null);

    const token = await saveCartRecovery({ orderId: attemptId, quote: QUOTE_FULL, contact: CONTACT, now: NOW });

    const writes = storeMocks.commit.mock.calls[0][0];
    expect(writes).toHaveLength(3);
    const draft = writes[2];
    expect(draft.collection).toBe("Orders");
    expect(draft.id).toBe(abandonedDraftId(attemptId));
    expect(draft.create).toBe(true);
    expect(draft.data.attemptOrderId).toBe(attemptId);
    expect(draft.data.recoveryToken).toBe(token);
    expect(draft.data["Financial Status"]).toBe("abandoned");
    // لا كتابة إطلاقًا على رقم المحاولة نفسه — إنشاء الطلب يستخدم create: true.
    expect(writes.some((write) => write.collection === "Orders" && write.id === attemptId)).toBe(false);
    // والقراءة كانت من رقم المسودة لا رقم المحاولة.
    expect(storeMocks.get).toHaveBeenCalledWith("Orders", abandonedDraftId(attemptId));
    expect(storeMocks.get).not.toHaveBeenCalledWith("Orders", attemptId);
  });

  it("المسودة المؤجّلة القائمة تُحدَّث بالتوكن وحده كذلك", async () => {
    const attemptId = durableAttemptId();
    storeMocks.get
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ data: { "Financial Status": "abandoned" }, version: "v4" });

    await saveCartRecovery({ orderId: attemptId, quote: QUOTE_FULL, contact: CONTACT, now: NOW });

    const draft = storeMocks.commit.mock.calls[0][0][2];
    expect(draft.id).toBe(abandonedDraftId(attemptId));
    expect(draft.version).toBe("v4");
    expect(draft.data).toEqual({ recoveryToken: expect.any(String) });
  });

  it("اللقطة نفسها تُحفظ لرقم المحاولة، فلينك الاسترجاع لا يتغير", async () => {
    const attemptId = durableAttemptId();
    storeMocks.get.mockResolvedValue(null);
    const token = await saveCartRecovery({ orderId: attemptId, quote: QUOTE_FULL, contact: CONTACT, now: NOW });
    const writes = storeMocks.commit.mock.calls[0][0];
    expect(writes[0]).toMatchObject({ collection: "WindCartRecoveryOrders", id: attemptId, data: { token } });
    expect(writes[1]).toMatchObject({ collection: "WindCartRecovery", id: token, data: { orderId: attemptId } });
  });
});

describe("markAbandonedDraftConverted", () => {
  const ATTEMPT = "WIND-D-11111111-2222-4333-8444-555555555555";
  const DRAFT = "WIND-A-11111111-2222-4333-8444-555555555555";

  beforeEach(() => {
    storeMocks.get.mockReset();
    storeMocks.commit.mockReset();
    storeMocks.commit.mockResolvedValue({});
  });

  it("مسودة مؤجّلة قائمة تُعلَّم converted بشرط النسخة", async () => {
    storeMocks.get.mockResolvedValue({ data: { "Financial Status": "abandoned" }, version: "dv9" });
    const marked = await markAbandonedDraftConverted({ orderId: ATTEMPT, now: () => new Date("2026-11-26T10:00:00.000Z") });
    expect(marked).toBe(true);
    expect(storeMocks.get).toHaveBeenCalledWith("Orders", DRAFT);
    expect(storeMocks.commit).toHaveBeenCalledWith([{
      collection: "Orders", id: DRAFT, version: "dv9", merge: true,
      data: { "Financial Status": "converted", convertedAt: "2026-11-26T10:00:00.000Z" },
    }]);
  });

  it("لا مسودة: لا كتابة", async () => {
    storeMocks.get.mockResolvedValue(null);
    expect(await markAbandonedDraftConverted({ orderId: ATTEMPT })).toBe(false);
    expect(storeMocks.commit).not.toHaveBeenCalled();
  });

  it("معلَّمة سابقًا أو ليست مسودة: لا كتابة", async () => {
    storeMocks.get.mockResolvedValue({ data: { "Financial Status": "converted" }, version: "v1" });
    expect(await markAbandonedDraftConverted({ orderId: ATTEMPT })).toBe(false);
    expect(storeMocks.commit).not.toHaveBeenCalled();
  });

  it("الواجهة القديمة (نفس رقم الطلب): لا تلمس المستند", async () => {
    expect(await markAbandonedDraftConverted({ orderId: "WIND-12345-AB" })).toBe(false);
    expect(storeMocks.get).not.toHaveBeenCalled();
    expect(storeMocks.commit).not.toHaveBeenCalled();
  });

  it("النسخة الصامتة: الفشل يُبتلع ولا يرمي", async () => {
    storeMocks.get.mockRejectedValue(new Error("down"));
    await expect(markAbandonedDraftConvertedQuietly({ orderId: ATTEMPT })).resolves.toBe(false);
  });
});
