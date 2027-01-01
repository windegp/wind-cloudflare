// تطبيع ct / st / zp لـMeta في مسار التتبع فقط:
//   • ct: حروف صغيرة، بلا ترقيم ولا رموز ولا مسافات (paris / newyork).
//   • st: نفس القاعدة لغير الولايات المتحدة.
//   • zp: حروف صغيرة بلا مسافات ولا شرطة، ويتبعت بس لو شكله رمز بريدي معقول.
// القيمة المخزنة والمعروضة ما بتتلمسش، والتطبيع بيحصل وقت تجهيز الحقل لـMeta.
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  normalizePlaceForMetaHash,
  normalizePostalCodeForMetaHash,
} from "@/lib/metaEventData";
import { buildManualOrderPurchasePayload } from "@/lib/metaPurchaseEvent";

const mocks = vi.hoisted(() => ({ readAccountEventData: vi.fn() }));

vi.mock("@/lib/apiGuards", async (importOriginal) => ({
  ...(await importOriginal()),
  enforceRateLimit: vi.fn(async () => null),
}));
vi.mock("@/lib/accountEventData", async (importOriginal) => ({
  ...(await importOriginal()),
  readAccountEventData: mocks.readAccountEventData,
}));

import { POST } from "@/app/api/fb-track/route";

const sha256 = async (text) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
};

function call(body) {
  return POST(new Request("https://windeg.com/api/fb-track", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://windeg.com" },
    body: JSON.stringify(body),
  }));
}

function sentUserData() {
  return JSON.parse(fetch.mock.calls[0][1].body).data[0].user_data;
}

beforeEach(() => {
  process.env.FB_CONVERSIONS_TOKEN = "token-for-tests";
  mocks.readAccountEventData.mockReset();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ events_received: 1 }), { status: 200 })));
});

describe("تطبيع المدينة والمحافظة", () => {
  it("يشيل التشكيل والتطويل من العربية ويسيب الهمزة والتاء المربوطة زي ما هي", () => {
    expect(normalizePlaceForMetaHash("الْإِسْكَنْدَرِيَّة")).toBe("الإسكندرية");
    expect(normalizePlaceForMetaHash("الإسكندرية")).toBe("الإسكندرية");
    expect(normalizePlaceForMetaHash("الْقَاهِرَة")).toBe("القاهرة");
  });

  it("حروف صغيرة بلا ترقيم ولا رموز ولا مسافات", () => {
    expect(normalizePlaceForMetaHash("  New York ")).toBe("newyork");
    expect(normalizePlaceForMetaHash("Cairo, EG")).toBe("cairoeg");
    expect(normalizePlaceForMetaHash("القاهرة - مدينة نصر")).toBe("القاهرةمدينةنصر");
    expect(normalizePlaceForMetaHash("Port-Said")).toBe("portsaid");
  });

  it("الفاضي والقيم غير النصية ما بتطلعش قيمة", () => {
    expect(normalizePlaceForMetaHash("")).toBeUndefined();
    expect(normalizePlaceForMetaHash("   ")).toBeUndefined();
    expect(normalizePlaceForMetaHash("!!")).toBeUndefined();
    expect(normalizePlaceForMetaHash(undefined)).toBeUndefined();
    expect(normalizePlaceForMetaHash(null)).toBeUndefined();
  });

  it("النتيجة ثابتة لنفس المدخل", () => {
    const first = normalizePlaceForMetaHash("مدينة نصر");
    const second = normalizePlaceForMetaHash("مدينة نصر");
    expect(first).toBe(second);
  });
});

describe("تطبيع الرمز البريدي", () => {
  it("يقبل رمزًا معقولًا ويشيل المسافات والشرطات", () => {
    expect(normalizePostalCodeForMetaHash("11511")).toBe("11511");
    expect(normalizePostalCodeForMetaHash(" 11511 ")).toBe("11511");
    expect(normalizePostalCodeForMetaHash("M1 1AE")).toBe("m11ae");
    expect(normalizePostalCodeForMetaHash("75018-")).toBe("75018");
  });

  it("بيرفض الفاضي والقصير والنص اللي مفيهوش رقم", () => {
    expect(normalizePostalCodeForMetaHash("")).toBeUndefined();
    expect(normalizePostalCodeForMetaHash("   ")).toBeUndefined();
    expect(normalizePostalCodeForMetaHash("12")).toBeUndefined();
    expect(normalizePostalCodeForMetaHash("abc")).toBeUndefined();
    expect(normalizePostalCodeForMetaHash("12345678901")).toBeUndefined();
    expect(normalizePostalCodeForMetaHash(undefined)).toBeUndefined();
  });
});

describe("/api/fb-track — الحقول المطبَّعة في الطلب الخارجي", () => {
  const RAW = {
    email: "user@example.com", phone: "01026628476", first_name: "إسلام", last_name: "عبدالحكيم",
    city: "الْإِسْكَنْدَرِيَّة", state: "الإسكندرية - قسم أول", country: "eg", zip: "11511",
  };

  it("يبعت ct وst وzp مجزّئين بعد التطبيع", async () => {
    mocks.readAccountEventData.mockResolvedValue({ accountId: "sub-1", fields: { ...RAW } });
    await call({ event_name: "ViewContent", event_id: "n1" });
    const userData = sentUserData();
    expect(userData.ct).toBe(await sha256("الإسكندرية"));
    // "الإسكندرية - قسم أول": المسافات والشرطة يتشالوا، والتاء المربوطة فاضلة.
    expect(userData.st).toBe(await sha256("الإسكندرية" + "قسم" + "أول"));
    expect(userData.zp).toBe(await sha256("11511"));
  });

  it("القيمة المخزنة ما بتتغيرش بعد التطبيع", async () => {
    const fields = { ...RAW };
    mocks.readAccountEventData.mockResolvedValue({ accountId: "sub-1", fields });
    await call({ event_name: "ViewContent", event_id: "n2" });
    expect(fields.city).toBe(RAW.city);
    expect(fields.state).toBe(RAW.state);
    expect(fields.zip).toBe(RAW.zip);
  });

  it("ما بيبعتش zp لو مفيش رمز بريدي", async () => {
    mocks.readAccountEventData.mockResolvedValue({ accountId: "sub-1", fields: { ...RAW, zip: "" } });
    await call({ event_name: "ViewContent", event_id: "n3" });
    expect(sentUserData().zp).toBeUndefined();
  });

  it("ما بيبعتش zp لو الرمز غير معقول", async () => {
    mocks.readAccountEventData.mockResolvedValue({ accountId: "sub-1", fields: { ...RAW, zip: "abc" } });
    await call({ event_name: "ViewContent", event_id: "n4" });
    expect(sentUserData().zp).toBeUndefined();
  });

  it("الرمز الجاي مع الطلب يعلو على رمز الملف ويتطبّع برضه", async () => {
    mocks.readAccountEventData.mockResolvedValue({ accountId: "sub-1", fields: { ...RAW, zip: "11511" } });
    await call({ event_name: "CompleteRegistration", event_id: "n5", zip: "M1 1AE" });
    expect(sentUserData().zp).toBe(await sha256("m11ae"));
  });

  it("نفس المدخل بيدي نفس الهاش في كل مرة", async () => {
    mocks.readAccountEventData.mockResolvedValue({ accountId: "sub-1", fields: { ...RAW } });
    await call({ event_name: "ViewContent", event_id: "n6" });
    const first = sentUserData().ct;
    fetch.mockClear();
    await call({ event_name: "ViewContent", event_id: "n7" });
    expect(sentUserData().ct).toBe(first);
  });
});

describe("الطلب اليدوي — نفس التطبيع", () => {
  const order = {
    orderId: "WIND-9",
    customer: {
      firstName: "إسلام", lastName: "عبدالحكيم", city: "الْقَاهِرَة", governorate: "القاهرة",
      postalCode: "11511", email: "buyer@example.com", phone: "01026628476",
    },
    financials: { total: 500, currency: "EGP", lineItems: [{ productId: "p1", qty: 1, price: 500 }] },
  };

  it("يبعت ct وst وzp مطبَّعين ومجزّئين", async () => {
    const { data } = await buildManualOrderPurchasePayload(order, { now: () => 1_700_000_000_000 });
    expect(data[0].user_data.ct).toBe(await sha256("القاهرة"));
    expect(data[0].user_data.st).toBe(await sha256("القاهرة"));
    expect(data[0].user_data.zp).toBe(await sha256("11511"));
  });

  it("ما بيبعتش zp لو الطلب مفيهوش رمز بريدي", async () => {
    const { data } = await buildManualOrderPurchasePayload(
      { ...order, customer: { ...order.customer, postalCode: "" } },
      { now: () => 1_700_000_000_000 }
    );
    expect(data[0].user_data.zp).toBeUndefined();
  });
});
