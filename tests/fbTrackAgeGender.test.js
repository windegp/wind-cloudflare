// /api/fb-track: db وge بيتبعتوا للمسجّل فقط، مجزّأين، وبعد إثبات السن.
// الزائر ما بيبعتش ولا واحد منهم، والقيم الفاضية أو الغلط ما بتتحوّلش لتخمين.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";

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

const sha = (value) => createHash("sha256").update(String(value)).digest("hex");

function call(body) {
  return POST(new Request("https://windeg.com/api/fb-track", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://windeg.com" },
    body: JSON.stringify(body),
  }));
}

function sentUserData() {
  const [, options] = fetch.mock.calls[0];
  return JSON.parse(options.body).data[0].user_data;
}

const accountWith = (extra) => ({
  accountId: "109876543210987654321",
  fields: {
    email: "user@example.com", phone: "01026628476", first_name: "إسلام", last_name: "عبدالحكيم",
    city: "مدينة نصر", state: "القاهرة", country: "eg", ...extra,
  },
});

beforeEach(() => {
  process.env.FB_CONVERSIONS_TOKEN = "token-for-tests";
  mocks.readAccountEventData.mockReset();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ events_received: 1 }), { status: 200 })));
});

describe("db وge في CAPI", () => {
  it("مسجّل بتاريخ وجنس صالحين: بيتبعتوا مجزّأين SHA-256", async () => {
    mocks.readAccountEventData.mockResolvedValue(accountWith({ birthdate: "1989-09-09", gender: "male" }));
    await call({ event_name: "CompleteRegistration", event_id: "e1" });
    const userData = sentUserData();
    expect(userData.db).toBe(sha("19890909"));
    expect(userData.ge).toBe(sha("m"));
    // مجزّأ: مفيش قيمة خام في الطلب
    expect(JSON.stringify(userData)).not.toContain("1989");
  });

  it("تاريخ ناقص: مفيش db ولا ge، وباقي الحقول زي ما هي", async () => {
    mocks.readAccountEventData.mockResolvedValue(accountWith({ birthdate: "", gender: "male" }));
    await call({ event_name: "CompleteRegistration", event_id: "e1" });
    const userData = sentUserData();
    expect(userData.db).toBeUndefined();
    expect(userData.ge).toBeUndefined();
    expect(userData.em).toBe(sha("user@example.com"));
  });

  it("أقل من ١٨: مفيش db ولا ge", async () => {
    const lastYear = new Date();
    const birthdate = `${lastYear.getFullYear() - 17}-01-15`;
    mocks.readAccountEventData.mockResolvedValue(accountWith({ birthdate, gender: "female" }));
    await call({ event_name: "CompleteRegistration", event_id: "e1" });
    const userData = sentUserData();
    expect(userData.db).toBeUndefined();
    expect(userData.ge).toBeUndefined();
  });

  it("تاريخ غير صالح: مفيش db ولا ge", async () => {
    mocks.readAccountEventData.mockResolvedValue(accountWith({ birthdate: "1989-02-30", gender: "female" }));
    await call({ event_name: "CompleteRegistration", event_id: "e1" });
    const userData = sentUserData();
    expect(userData.db).toBeUndefined();
    expect(userData.ge).toBeUndefined();
  });

  it("زائر (مفيش حساب): مفيش db ولا ge", async () => {
    mocks.readAccountEventData.mockResolvedValue(null);
    await call({ event_name: "PageView", event_id: "e1" });
    const userData = sentUserData();
    expect(userData.db).toBeUndefined();
    expect(userData.ge).toBeUndefined();
  });

  it("مسح الحقل في الحساب (سلسلة فاضية): ما بيتبعتش بعد كده", async () => {
    mocks.readAccountEventData.mockResolvedValue(accountWith({ birthdate: "", gender: "" }));
    await call({ event_name: "CompleteRegistration", event_id: "e1" });
    const userData = sentUserData();
    expect(userData.db).toBeUndefined();
    expect(userData.ge).toBeUndefined();
  });
});
