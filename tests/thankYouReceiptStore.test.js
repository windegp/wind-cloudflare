import { describe, expect, it } from "vitest";
import { MAX_STORED_RECEIPTS, readConfirmedReceipt, saveConfirmedReceipt } from "@/lib/thankYouReceiptStore";

function storage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    size: () => map.size,
    keys: () => [...map.keys()],
  };
}

const receipt = (orderId, over = {}) => ({ orderId, durable: true, status: "paid", confirmedByServer: true, total: 1660, ...over });

describe("إيصال الطلب المحفوظ بعد الدفع", () => {
  it("يُقرأ بعد أن يموت التاب (تخزين دائم لا جلسة)", () => {
    const s = storage();
    expect(saveConfirmedReceipt(s, receipt("WIND-D-1"))).toBe(true);
    expect(readConfirmedReceipt(s, "WIND-D-1")).toMatchObject({ orderId: "WIND-D-1", status: "paid" });
  });

  it("بلا رقم في الرابط يقرأ الأحدث المحفوظ", () => {
    const s = storage();
    saveConfirmedReceipt(s, receipt("WIND-D-1"));
    saveConfirmedReceipt(s, receipt("WIND-D-2"));
    expect(readConfirmedReceipt(s, null)?.orderId).toBe("WIND-D-2");
  });

  it("رقم غير محفوظ لا يُعيد إيصال طلب آخر", () => {
    const s = storage();
    saveConfirmedReceipt(s, receipt("WIND-D-1"));
    expect(readConfirmedReceipt(s, "WIND-D-9")).toBeNull();
  });

  it("يحفظ الأحدث ويُسقط الأقدم عند تجاوز الحد", () => {
    const s = storage();
    for (let i = 0; i < MAX_STORED_RECEIPTS + 3; i++) saveConfirmedReceipt(s, receipt(`WIND-D-${i}`));
    expect(readConfirmedReceipt(s, "WIND-D-0")).toBeNull();
    expect(readConfirmedReceipt(s, `WIND-D-${MAX_STORED_RECEIPTS + 2}`)).not.toBeNull();
  });

  it("تخزين ممنوع أو بيانات تالفة لا يرمي", () => {
    expect(readConfirmedReceipt(null, "WIND-D-1")).toBeNull();
    expect(saveConfirmedReceipt(null, receipt("WIND-D-1"))).toBe(false);
    const broken = storage();
    broken.setItem("wind_receipt_index_v1", "not-json");
    broken.setItem("wind_receipt_v1:WIND-D-1", "{{{");
    expect(readConfirmedReceipt(broken, "WIND-D-1")).toBeNull();
  });
});
