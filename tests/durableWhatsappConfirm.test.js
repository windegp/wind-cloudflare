// تأكيد الواتساب على المسار المؤجّل: مهمة `customer_whatsapp` في نفس
// الصندوق، بنفس القالب ونفس حماية `claimWhatsappAutoConfirm`، فما تتبعتش
// مرتين لنفس الطلب.
import { beforeEach, describe, expect, it, vi } from "vitest";

const kvState = vi.hoisted(() => ({ store: new Map() }));
const mocks = vi.hoisted(() => ({ firestoreAdminSet: vi.fn() }));

vi.mock("@/lib/firestoreAdmin", () => ({ firestoreAdminSet: mocks.firestoreAdminSet }));
vi.mock("@/lib/kv-cache", () => ({
  getKV: vi.fn(async () => ({
    get: async (key) => kvState.store.get(key) ?? null,
    put: async (key, value) => { kvState.store.set(key, value); },
    delete: async (key) => { kvState.store.delete(key); },
  })),
}));

import { checkoutDeliveryHandlers } from "@/lib/checkoutDeliveryHandlers";

const ORDER_ID = "WIND-D-11111111-2222-4333-8444-555555555555";

function storeWith(data) {
  return { get: vi.fn(async () => ({ id: ORDER_ID, data, version: 1 })), commit: vi.fn(async () => ({ ok: true })) };
}

function context() {
  return {
    order: {
      orderId: ORDER_ID,
      customer: { phone: "01000000000", email: "a@b.com" },
      financials: { total: 450 },
    },
  };
}

describe("customer_whatsapp على المسار المؤجّل", () => {
  beforeEach(() => {
    kvState.store.clear();
    mocks.firestoreAdminSet.mockReset().mockResolvedValue(undefined);
    process.env.WHATSAPP_ACCESS_TOKEN = "test-token";
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ messages: [{ id: "wamid.TEST123" }] }),
    }));
  });

  it("طلب COD مؤجّل بيتبعتله تأكيد واحد وبيسجّل الـwamid", async () => {
    const handlers = checkoutDeliveryHandlers({ store: storeWith({ "Order Number": 1042, Total: 450, Phone: "01000000000" }) });
    const result = await handlers.customer_whatsapp(context());
    expect(result.ok).toBe(true);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.firestoreAdminSet).toHaveBeenCalledTimes(1);
    const [collection, docId, payload] = mocks.firestoreAdminSet.mock.calls[0];
    expect(collection).toBe("whatsappConfirmations");
    expect(docId).toBe("wamid.TEST123");
    expect(payload).toMatchObject({ wamid: "wamid.TEST123", orderId: ORDER_ID, orderNumber: "1042" });
  });

  it("إعادة نفس المهمة ما بتبعتش رسالة تانية", async () => {
    const handlers = checkoutDeliveryHandlers({ store: storeWith({ "Order Number": 1042, Total: 450 }) });
    await handlers.customer_whatsapp(context());
    const second = await handlers.customer_whatsapp(context());
    expect(second).toMatchObject({ ok: false, skipped: "already_sent" });
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it("الطلب التجريبي ما بيتبعتش له تأكيد", async () => {
    const handlers = checkoutDeliveryHandlers({ store: storeWith({ "Order Number": 1043, Total: 100, isTest: true }) });
    const result = await handlers.customer_whatsapp(context());
    expect(result).toMatchObject({ ok: false, skipped: "test_order" });
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
