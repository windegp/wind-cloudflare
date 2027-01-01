// Purchase السيرفري يحمل نفس external_id و db/ge التي تحملها باقي الأحداث.
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

const account = vi.hoisted(() => vi.fn());
vi.mock("@/lib/accountEventData", () => ({ readAccountEventData: account }));
vi.mock("@/lib/apiGuards", async (importOriginal) => ({
  ...(await importOriginal()),
  enforceRateLimit: vi.fn(async () => null),
}));

import { readPurchaseIdentity } from "@/lib/metaPurchaseIdentity";
import { sanitizeMetaCookies } from "@/lib/durableCheckout";
import { POST as fbTrackPOST } from "@/app/api/fb-track/route";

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

  // ── تطابق الهاش حرفيًا مع /api/fb-track ────────────────────────────────
  // الاختبار بيقارن الناتج الفعلي من المسارين لنفس القيمة، مش مبدأ التنفيذ.
  it("نفس قيمة المتصفح بتدي نفس الهاش في Purchase وفي /api/fb-track، حتى الطويلة", async () => {
    account.mockResolvedValue(null);
    process.env.FB_CONVERSIONS_TOKEN = "token-for-tests";
    const values = [
      "wind-m6h0k2-a1b2c3d4",
      "wind-" + "x".repeat(300),           // أطول من ١٢٨ حرف: القصّ كان بيكسر التطابق
      "WIND-UPPER-9",                       // التطبيع بيوحّد الحالة
      "  wind-spaced  ",
    ];
    for (const visitorId of values) {
      const fetchMock = vi.fn(async () => new Response(JSON.stringify({ events_received: 1 }), { status: 200 }));
      vi.stubGlobal("fetch", fetchMock);
      const response = await fbTrackPOST(new Request("https://windeg.com/api/fb-track", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://windeg.com" },
        body: JSON.stringify({ event_name: "AddToCart", event_id: "e1", external_id: visitorId }),
      }));
      expect(response.status).toBe(200);
      const sent = JSON.parse(fetchMock.mock.calls[0][1].body).data[0].user_data.external_id;
      const identity = await readPurchaseIdentity({}, visitorId);
      expect(identity.visitorHash).toBe(sent);
      expect(identity.visitorHash).toMatch(/^[0-9a-f]{64}$/);
    }
  });
});
