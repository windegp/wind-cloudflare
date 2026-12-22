// ============================================
// الربط عند إنشاء الطلب (التصميم ٤.١)
// ============================================
//
// العميل المسجَّل: الطلب ورابطه وصفّ الأثر في commit واحد.
// الزائر: لا كتابة إضافية واحدة — نفس عدد الكتابات قبل هذا التغيير.
// فشل كتابة الرابط: الطلب يفشل كله ولا يبقى أثر جزئي، فإعادة المحاولة آمنة.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/googleServiceAccount", () => ({ getGoogleAccessToken: vi.fn() }));
import { persistVerifiedCheckout, CHECKOUT_ATTEMPTS } from "@/lib/durableCheckout";
import { ORDER_LINKS_COLLECTION, LINK_AUDIT_COLLECTION } from "@/lib/linkAudit";

const quote = {
  subtotal: 1000, discount: 0, shipping: 70, total: 1070,
  cartItems: [{ id: "A", qty: 1 }],
  lineItems: [{ productId: "A", price: 1000, quantity: 1 }],
  discountLines: [],
  customerIdentity: { email: "new@example.com", phone: "01012345678", governorate: "Cairo" },
};
const input = {
  orderId: "WIND-link-0001", paymentMethod: "cod", quoteToken: "signed",
  formData: { email: "new@example.com", phone: "01012345678", firstName: "Ali", lastName: "Test", address: "Address", city: "Cairo", governorate: "Cairo" },
};

let docs, versions, serial, store, verify;
beforeEach(() => {
  docs = new Map(); versions = new Map(); serial = 0;
  verify = vi.fn(async () => structuredClone(quote));
  store = {
    get: vi.fn(async (c, id) => docs.has(`${c}/${id}`)
      ? { data: structuredClone(docs.get(`${c}/${id}`)), version: versions.get(`${c}/${id}`) || "seed" }
      : null),
    commit: vi.fn(async (writes) => {
      if (writes.some((w) => (w.create && docs.has(`${w.collection}/${w.id}`)) || (w.version && versions.get(`${w.collection}/${w.id}`) !== w.version))) {
        throw Object.assign(new Error("conflict"), { code: "ORDER_WRITE_CONFLICT" });
      }
      for (const w of writes) {
        docs.set(`${w.collection}/${w.id}`, structuredClone(w.data));
        versions.set(`${w.collection}/${w.id}`, String(++serial));
      }
    }),
  };
});
const run = (over = {}) => persistVerifiedCheckout({ ...input, ...over }, { store, verify, now: () => new Date("2026-12-22T17:00:00Z") });

describe("الربط عند إنشاء الطلب", () => {
  it("عميل مسجَّل: الرابط وصفّ الأثر في نفس الـcommit، بكتابة واحدة", async () => {
    await run({ accountPhone: "01012345678" });

    expect(store.commit).toHaveBeenCalledTimes(1);
    const writes = store.commit.mock.calls[0][0];
    const linkWrite = writes.find((w) => w.collection === ORDER_LINKS_COLLECTION);
    const auditWrite = writes.find((w) => w.collection === LINK_AUDIT_COLLECTION);
    expect(linkWrite).toBeTruthy();
    expect(auditWrite).toBeTruthy();
    expect(linkWrite.create).toBe(true);
    expect(linkWrite.data).toMatchObject({
      orderId: input.orderId, accountPhone: "01012345678", state: "linked", method: "checkout_session",
    });
    expect(auditWrite.create).toBe(true);
    expect(auditWrite.data).toMatchObject({
      orderId: input.orderId, seq: 1, action: "link", method: "checkout_session", actorType: "customer", prevHash: "",
    });
    expect(auditWrite.data.hash).toMatch(/^[0-9a-f]{64}$/);
    // الطلب نفسه ورقمه في نفس الكتابة
    expect(docs.has(`Orders/${input.orderId}`)).toBe(true);
    expect(docs.get(`${CHECKOUT_ATTEMPTS}/${input.orderId}`).orderNumber).toBe(1851);
    expect(docs.size).toBe(10);
  });

  it("الزائر: صفر كتابة إضافية، ونفس ثماني كتابات ما قبل التغيير", async () => {
    await run();
    expect(store.commit).toHaveBeenCalledTimes(1);
    const writes = store.commit.mock.calls[0][0];
    expect(writes.some((w) => w.collection === ORDER_LINKS_COLLECTION || w.collection === LINK_AUDIT_COLLECTION)).toBe(false);
    expect(docs.size).toBe(8);
  });

  it("رقم حساب غير صالح لا يربط ولا يكسر الطلب", async () => {
    await run({ accountPhone: "12345" });
    expect(docs.size).toBe(8);
    expect(docs.has(`${ORDER_LINKS_COLLECTION}/${input.orderId}`)).toBe(false);
  });

  it("فشل كتابة الرابط يُفشل الطلب كله: لا رابط بلا طلب ولا طلب بلا رابط", async () => {
    const originalCommit = store.commit;
    store.commit = vi.fn(async (writes) => {
      // يفشل فقط لأن كتابة الرابط موجودة
      if (writes.some((w) => w.collection === ORDER_LINKS_COLLECTION)) {
        throw Object.assign(new Error("link write failed"), { code: "ORDER_WRITE_CONFLICT" });
      }
      return originalCommit(writes);
    });

    await expect(run({ accountPhone: "01012345678" })).rejects.toBeTruthy();
    expect(store.commit).toHaveBeenCalled();
    // لا كتابة جزئية: لا طلب، لا محاولة، لا رقم، لا رابط، لا أثر
    expect(docs.size).toBe(0);
  });
});
