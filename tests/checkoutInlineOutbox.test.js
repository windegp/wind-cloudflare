// تنفيذ مهام الطلب داخل نفس الطلب: بعد الـcommit فقط، بلا رمي، وبلا تنفيذ مزدوج
// مع المُشغّل الدوري (نفس الحجز وشرط النسخة في processCheckoutJob).
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/googleServiceAccount", () => ({ getGoogleAccessToken: vi.fn() }));
import { runOrderOutboxInline, orderOutboxJobIds, ORDER_OUTBOX_TYPES } from "@/lib/checkoutInlineOutbox";
import { processCheckoutJob } from "@/lib/checkoutOutbox";

const ORDER = "WIND-D-11111111-2222-4333-8444-555555555555";
let docs, store, handlers, serial, clock;
const seed = (key, data) => docs.set(key, { data: structuredClone(data), version: String(++serial) });
const key = (id) => `WindCheckoutOutbox/${id}`;

beforeEach(() => {
  docs = new Map(); serial = 0; clock = Date.parse("2026-11-23T14:00:00Z");
  handlers = Object.fromEntries(ORDER_OUTBOX_TYPES.map((type) => [type, vi.fn(async () => ({ providerId: `p-${type}` }))]));
  for (const type of ORDER_OUTBOX_TYPES) {
    seed(key(`${ORDER}.${type}`), { orderId: ORDER, type, state: "pending", attempts: 0, nextAttemptAt: new Date(clock).toISOString() });
  }
  seed(`WindCheckoutAttempts/${ORDER}`, { status: "confirmed" });
  seed(`Orders/${ORDER}`, { Name: ORDER, "Financial Status": "pending" });
  store = {
    get: vi.fn(async (c, id) => structuredClone(docs.get(`${c}/${id}`) || null)),
    commit: vi.fn(async (writes) => {
      for (const w of writes) if (docs.get(`${w.collection}/${w.id}`)?.version !== w.version) throw Object.assign(new Error("conflict"), { code: "ORDER_WRITE_CONFLICT" });
      for (const w of writes) seed(`${w.collection}/${w.id}`, { ...docs.get(`${w.collection}/${w.id}`).data, ...w.data });
    }),
  };
});

const run = () => runOrderOutboxInline({ orderId: ORDER, store, handlers, now: () => new Date(clock) });

describe("runOrderOutboxInline", () => {
  it("ينفّذ مهام الطلب الخمسة بالترتيب ويعلّمها", async () => {
    const results = await run();
    for (const type of ORDER_OUTBOX_TYPES) {
      expect(handlers[type]).toHaveBeenCalledTimes(1);
      expect(results[`${ORDER}.${type}`].state).toBe(type.endsWith("_email") ? "sent" : "done");
      expect(docs.get(key(`${ORDER}.${type}`)).data.state).toBe(type.endsWith("_email") ? "sent" : "done");
    }
    // الترتيب: العدّادات أولًا ثم إيميل الأدمن ثم العميل ثم الإشعار.
    const order = ORDER_OUTBOX_TYPES.map((type) => handlers[type].mock.invocationCallOrder[0]);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("لا ينفّذ شيئًا قبل وجود الطلب المؤكَّد — والمهمة تصير retry", async () => {
    docs.delete(`WindCheckoutAttempts/${ORDER}`);
    await run();
    for (const type of ORDER_OUTBOX_TYPES) expect(handlers[type]).not.toHaveBeenCalled();
    expect(docs.get(key(`${ORDER}.customer_email`)).data).toMatchObject({ state: "retry", lastError: "HANDLER_FAILED" });
  });

  it("تشغيل ثانٍ لا يعيد الإرسال (نفس حماية المُشغّل)", async () => {
    await run();
    await run();
    for (const type of ORDER_OUTBOX_TYPES) expect(handlers[type]).toHaveBeenCalledTimes(1);
  });

  it("فشل مهمة لا يرمي ولا يوقف البقية", async () => {
    handlers.customer_email.mockRejectedValue(new Error("provider down"));
    const results = await run();
    expect(results[`${ORDER}.customer_email`].state).toBe("retry");
    expect(results[`${ORDER}.admin_push`].state).toBe("done");
    expect(handlers.admin_push).toHaveBeenCalledTimes(1);
    expect(docs.get(key(`${ORDER}.customer_email`)).data).toMatchObject({ state: "retry", lastError: "HANDLER_FAILED" });
  });

  it("مهمة غير موجودة (طلب بطاقة أو تجريبي) تُتجاوَز بلا رمي", async () => {
    const results = await runOrderOutboxInline({ orderId: "WIND-D-other", store, handlers, now: () => new Date(clock) });
    expect(Object.values(results).every((r) => r.state === "inline_skipped")).toBe(true);
  });

  it("المُشغّل بعد التنفيذ الفوري يجد المهام منتهية فلا يعيدها", async () => {
    await run();
    const again = await processCheckoutJob(`${ORDER}.customer_email`, { store, handlers, now: () => new Date(clock) });
    expect(again).toEqual({ state: "sent", skipped: true });
    expect(handlers.customer_email).toHaveBeenCalledTimes(1);
  });

  it("orderOutboxJobIds: نفس صيغة معرّفات الإنشاء", () => {
    // الواتساب بعد العدّادات (اللي بيصرف رقم الطلب) وقبل الإيميلات.
    // meta_purchase آخر القائمة: Purchase من السيرفر بنفس event_id المتصفح.
    expect(orderOutboxJobIds("WIND-X")).toEqual(["WIND-X.customer_counters", "WIND-X.customer_whatsapp", "WIND-X.admin_email", "WIND-X.customer_email", "WIND-X.admin_push", "WIND-X.meta_purchase"]);
  });
});
