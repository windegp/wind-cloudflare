// حفظ الملف من جلسة «email» (دخول الكود): كان بيرجع 401 لأن قارئ الجلسة
// القديم ما بيعرفش النوع ده، فالحفظ في الشاشة كان بيفشل دايمًا.
import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  saved: [],
  profileReads: [],
  extrasSaved: [],
}));

vi.mock("@/lib/apiGuards", () => ({ isSameOrigin: () => true, enforceRateLimit: async () => null }));
vi.mock("@/lib/googleProfile", () => ({
  // الجلسة القديمة ما بتعرفش جلسات البريد: نفس اللي بيحصل في الإنتاج.
  readAccountSession: async () => null,
  readProfile: async () => { throw new Error("should_not_read_google_profile"); },
  saveProfile: async () => { throw new Error("should_not_write_google_profile"); },
  cleanProfile: (input) => ({ firstName: String(input?.firstName || ""), lastName: String(input?.lastName || ""), email: String(input?.email || ""), phone: String(input?.phone || ""), gender: String(input?.gender || "") }),
}));
vi.mock("@/lib/accountEmailChange", () => ({
  readEmailSession: async () => ({ method: "email", email: "doaa@example.com", phone: "", google: false }),
}));
vi.mock("@/lib/accountCredentials", () => ({
  readAccountProfile: async (args) => { h.profileReads.push(args); return { firstName: "دعاء" }; },
  saveAccountProfile: async (args) => { h.saved.push(args); return true; },
}));
vi.mock("@/lib/accountProfileExtras", () => ({
  readProfileExtras: async () => ({ addresses: [], marketing: { email: "no", whatsapp: "no" } }),
  saveProfileExtras: async (_session, extras) => { h.extrasSaved.push(extras); return { ok: true, ...extras }; },
  cleanMarketing: (value) => ({ email: value?.email === "yes" ? "yes" : "no", whatsapp: value?.whatsapp === "yes" ? "yes" : "no" }),
}));
vi.mock("@/lib/accountAddresses", async (importOriginal) => ({
  ...(await importOriginal()),
  cleanAddressList: (list) => (Array.isArray(list) ? list : []),
}));

const { PUT, GET } = await import("@/app/api/account/profile/route");

function request(body) {
  return { json: async () => body, cookies: { get: () => ({ value: "token" }) }, headers: new Map([["origin", "https://windeg.com"]]) };
}

describe("حفظ الملف من جلسة البريد", () => {
  it("بيحفظ في مستند ملف الحساب بنفس البريد (مش 401)", async () => {
    h.saved.length = 0;
    const response = await PUT(request({ firstName: "دعاء", lastName: "إمام", gender: "female" }));
    expect(response.status).toBe(200);
    expect(h.saved).toHaveLength(1);
    expect(h.saved[0].accountId).toBe("doaa@example.com");
    expect(h.saved[0].fields.firstName).toBe("دعاء");
  });

  it("بيقرأ الملف من نفس المستند", async () => {
    h.profileReads.length = 0;
    const response = await GET(request({}));
    expect(response.status).toBe(200);
    expect(h.profileReads[0].accountId).toBe("doaa@example.com");
  });

  it("العناوين والتفضيلات بتتحفظ مع نفس الطلب", async () => {
    h.extrasSaved.length = 0;
    const response = await PUT(request({
      firstName: "دعاء",
      addresses: [{ id: "addr-1", address: "شارع", city: "القاهرة", governorate: "القاهرة", isDefault: true }],
      marketing: { email: "yes", whatsapp: "no" },
    }));
    expect(response.status).toBe(200);
    expect(h.extrasSaved).toHaveLength(1);
    expect(h.extrasSaved[0].marketing.email).toBe("yes");
  });
});
