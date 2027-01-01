// /api/fb-track: بيانات المسجّل تُكمل الناقص فقط، وبيانات الطلب تعلوها،
// والزائر بلا قراءة ملف، وفشل القراءة لا يمنع إرسال الحدث، ولا بيانات خام في الطلب.
import { beforeEach, describe, expect, it, vi } from "vitest";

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

const SUB = "109876543210987654321";
const BROWSER_ID = "browser-uuid-1234";
const RAW = {
  email: "user@example.com", phone: "01026628476", first_name: "إسلام", last_name: "عبدالحكيم",
  city: "مدينة نصر", state: "القاهرة", country: "eg",
};
const account = { accountId: SUB, fields: RAW };

function call(body) {
  return POST(new Request("https://windeg.com/api/fb-track", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://windeg.com" },
    body: JSON.stringify(body),
  }));
}

function sentPayload() {
  const [, options] = fetch.mock.calls[0];
  return JSON.parse(options.body);
}

beforeEach(() => {
  process.env.FB_CONVERSIONS_TOKEN = "token-for-tests";
  mocks.readAccountEventData.mockReset();
  mocks.readAccountEventData.mockResolvedValue(account);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ events_received: 1 }), { status: 200 })));
});

describe("fb-track مع حساب مسجّل", () => {
  it("fills ViewContent from the profile, hashed, with an external_id array", async () => {
    const response = await call({ event_name: "ViewContent", event_id: "e1", external_id: BROWSER_ID, content_ids: ["p1"] });
    expect(response.status).toBe(200);
    const { user_data } = sentPayload().data[0];
    expect(user_data.em).toMatch(/^[0-9a-f]{64}$/);
    expect(user_data.ph).toMatch(/^[0-9a-f]{64}$/);
    expect(user_data.fn).toMatch(/^[0-9a-f]{64}$/);
    expect(user_data.ln).toMatch(/^[0-9a-f]{64}$/);
    expect(user_data.ct).toMatch(/^[0-9a-f]{64}$/);
    expect(user_data.st).toMatch(/^[0-9a-f]{64}$/);
    expect(user_data.country).toMatch(/^[0-9a-f]{64}$/);
    // معرّف الحساب الثابت + معرّف المتصفح، مصفوفة.
    expect(Array.isArray(user_data.external_id)).toBe(true);
    expect(user_data.external_id).toHaveLength(2);
    expect(user_data.external_id.every((value) => /^[0-9a-f]{64}$/.test(value))).toBe(true);
  });

  it("sends no raw profile data in the outgoing request", async () => {
    await call({ event_name: "AddToCart", event_id: "e2", external_id: BROWSER_ID });
    const body = fetch.mock.calls[0][1].body;
    for (const value of [RAW.email, RAW.phone, RAW.first_name, RAW.last_name, RAW.city, RAW.state]) {
      expect(body).not.toContain(value);
    }
    expect(body).not.toContain(SUB);
  });

  it("keeps the order data ahead of the profile and fills only what is missing", async () => {
    await call({
      event_name: "CompleteRegistration", event_id: "e3", external_id: BROWSER_ID, order_id: "WIND-1",
      email: "buyer@example.com", phone: "01111111111", first_name: "مشتري",
    });
    const { user_data } = sentPayload().data[0];
    const sha256 = async (text) => {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
      return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
    };
    // بيانات الطلب هي التي تُجزَّأ، لا بيانات الملف.
    expect(user_data.em).toBe(await sha256("buyer@example.com"));
    expect(user_data.ph).toBe(await sha256("201111111111"));
    expect(user_data.fn).toBe(await sha256("مشتري"));
    // والناقص فقط يُكمل من الملف.
    expect(user_data.ln).toBe(await sha256(RAW.last_name));
    expect(user_data.st).toBe(await sha256(RAW.state));
  });
});

describe("fb-track لزائر أو عند فشل القراءة", () => {
  it("sends nothing from any profile for a guest", async () => {
    mocks.readAccountEventData.mockResolvedValue(null);
    const response = await call({ event_name: "ViewContent", event_id: "e4", external_id: BROWSER_ID });
    expect(response.status).toBe(200);
    const { user_data } = sentPayload().data[0];
    expect(user_data.em).toBeUndefined();
    expect(user_data.ph).toBeUndefined();
    expect(user_data.fn).toBeUndefined();
    // معرّف المتصفح وحده، كما كان قبل التغيير.
    expect(typeof user_data.external_id).toBe("string");
  });

  it("still sends the event when the profile read throws", async () => {
    mocks.readAccountEventData.mockRejectedValue(new Error("boom"));
    const response = await call({ event_name: "AddToCart", event_id: "e5", external_id: BROWSER_ID, content_ids: ["p1"] });
    expect(response.status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(1);
    const { user_data } = sentPayload().data[0];
    expect(user_data.em).toBeUndefined();
    expect(typeof user_data.external_id).toBe("string");
  });
});
