// Purchase السيرفري يحمل نفس external_id و db/ge التي تحملها باقي الأحداث.
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

const account = vi.hoisted(() => vi.fn());
vi.mock("@/lib/accountEventData", () => ({ readAccountEventData: account }));

import { readPurchaseIdentity } from "@/lib/metaPurchaseIdentity";
import { sanitizeMetaCookies } from "@/lib/durableCheckout";

const hash = (value) => createHash("sha256").update(value).digest("hex");

describe("هوية Purchase", () => {
  it("مسجّل بالغ: معرّف المتصفح ومعرّف الحساب و db و ge", async () => {
    account.mockResolvedValue({ accountId: "123456789", fields: { birthdate: "1990-05-04", gender: "female" } });
    const identity = await readPurchaseIdentity({}, "Visitor-1");
    expect(identity).toMatchObject({ visitorHash: hash("visitor-1"), accountHash: hash("123456789"), db: hash("19900504"), ge: hash("f") });
    expect(sanitizeMetaCookies(identity)).toMatchObject(identity);
  });

  it("زائر أو فشل القراءة: لا حساب ولا سن، ولا يوقف الطلب", async () => {
    account.mockRejectedValue(new Error("down"));
    expect(await readPurchaseIdentity({}, "")).toEqual({ visitorHash: "", accountHash: "", db: "", ge: "" });
  });

  it("قيمة غير مجزأة لا تُخزَّن", () => {
    expect(sanitizeMetaCookies({ accountHash: "01000000000", db: "19900504" })?.accountHash).toBeUndefined();
    expect(sanitizeMetaCookies({ accountHash: "01000000000", db: "19900504" })?.db).toBeUndefined();
  });
});
