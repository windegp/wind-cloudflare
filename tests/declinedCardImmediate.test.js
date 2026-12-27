// إشعار الرفض من كاشير يفتح COD فورًا، بلا سؤال كاشير ولا انتظار.
import { beforeEach, describe, expect, it, vi } from "vitest";

const lookup = vi.hoisted(() => vi.fn());
vi.mock("@/lib/kashierOrderLookup", async (original) => ({ ...(await original()), lookupKashierOrder: lookup }));

import { persistVerifiedCheckout, CHECKOUT_ATTEMPTS } from "@/lib/durableCheckout";
import { processPaymentReceipt, PAYMENT_RECEIPTS } from "@/lib/durablePayments";

const ID = "WIND-D-11111111-2222-4333-8444-555555555555";
const quote = { subtotal: 1000, discount: 0, shipping: 250, total: 1250, cartItems: [{ id: "A", qty: 1 }], lineItems: [{ productId: "A", price: 1000, quantity: 1 }], discountLines: [], customerIdentity: { email: "n@example.com", phone: "01012345678", governorate: "Cairo" } };
const form = { email: "n@example.com", phone: "01012345678", firstName: "Ali", lastName: "T", address: "A", city: "Cairo", governorate: "Cairo" };

let docs, versions, serial, store;
beforeEach(() => {
  lookup.mockReset().mockResolvedValue({ outcome: "unknown" });
  docs = new Map(); versions = new Map(); serial = 0;
  store = {
    get: async (c, id) => (docs.has(`${c}/${id}`) ? { data: structuredClone(docs.get(`${c}/${id}`)), version: versions.get(`${c}/${id}`) } : null),
    query: async () => [],
    commit: async (writes) => {
      for (const w of writes) {
        const key = `${w.collection}/${w.id}`;
        if ((w.create && docs.has(key)) || (w.version && versions.get(key) !== w.version)) throw Object.assign(new Error("conflict"), { code: "ORDER_WRITE_CONFLICT" });
      }
      for (const w of writes) {
        const key = `${w.collection}/${w.id}`;
        docs.set(key, w.merge ? { ...docs.get(key), ...w.data } : structuredClone(w.data));
        versions.set(key, String(++serial));
      }
    },
  };
});

const run = (paymentMethod) => persistVerifiedCheckout({ orderId: ID, paymentMethod, quoteToken: "q", formData: form },
  { store, verify: async () => structuredClone(quote) });
const webhook = async (status, n, code = "51") => {
  await store.commit([{ collection: PAYMENT_RECEIPTS, id: `r${n}`, data: { state: "received",
    event: { orderId: ID, transactionId: `T${n}`, status, amount: "1250", currency: "EGP", responseCode: code } } }]);
  return processPaymentReceipt(`r${n}`, { store });
};
const attempt = () => docs.get(`${CHECKOUT_ATTEMPTS}/${ID}`);

describe("رفض البطاقة", () => {
  it("بعد إشعار الرفض: COD فورًا بلا سؤال كاشير", async () => {
    await run("card");
    await webhook("FAILURE", 1);
    expect(await run("cod")).toMatchObject({ status: "confirmed", paymentMethod: "cod" });
    expect(lookup).not.toHaveBeenCalled();
  });

  it("إعادة فتح البوابة تمسح الرفض القديم", async () => {
    await run("card");
    await webhook("FAILURE", 1);
    await run("card");
    expect(attempt().cardDeclinedAt).toBe("");
    expect(await run("card")).toMatchObject({ status: "pending_payment", paymentMethod: "card" });
  });

  it("تكرار الدفع: نجاح ثانٍ لنفس المحاولة يذهب للمراجعة لا للضياع", async () => {
    await run("card");
    expect((await webhook("SUCCESS", 1, "00")).state).toBe("applied");
    expect((await webhook("SUCCESS", 2, "00")).state).toBe("review");
  });

  it("بلا إشعار: الكارت الثاني يمر فورًا، والـCOD كذلك", async () => {
    await run("card");
    expect(await run("card")).toMatchObject({ status: "pending_payment", paymentMethod: "card" });
    expect(await run("cod")).toMatchObject({ status: "confirmed", paymentMethod: "cod" });
  });
});
