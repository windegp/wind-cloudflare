// ترتيب الكتابة: الإضافات (دفتر العناوين) الأول، والملف بعده. لو الإضافات
// فشلت، الملف ما بيتكتبش خالص — عشان المرآة ما تتحركش والعميل اتقاله إن
// العنوان ما اتحفظش.
import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ saved: [], extrasSaved: [], extrasOk: true }));

vi.mock("@/lib/apiGuards", () => ({ isSameOrigin: () => true, enforceRateLimit: async () => null }));
vi.mock("@/lib/googleProfile", () => ({
  readAccountSession: async () => null,
  readProfile: async () => ({}),
  saveProfile: async () => true,
  cleanProfile: (input) => ({
    firstName: String(input?.firstName || ""), lastName: String(input?.lastName || ""),
    email: String(input?.email || ""), phone: String(input?.phone || ""),
    city: String(input?.city || ""), governorate: String(input?.governorate || ""),
    address: String(input?.address || ""), landmark: String(input?.landmark || ""),
  }),
}));
vi.mock("@/lib/accountEmailChange", () => ({
  readEmailSession: async () => ({ method: "email", email: "doaa@example.com", phone: "", google: false }),
}));
vi.mock("@/lib/accountCredentials", () => ({
  readAccountProfile: async () => ({}),
  saveAccountProfile: async (args) => { h.saved.push(args); return true; },
}));
vi.mock("@/lib/accountProfileExtras", () => ({
  readProfileExtras: async () => ({ addresses: [], marketing: { email: "no", whatsapp: "no" } }),
  saveProfileExtras: async (_session, extras) => {
    h.extrasSaved.push(extras);
    return h.extrasOk ? { ok: true, ...extras } : { ok: false };
  },
  cleanMarketing: (value) => ({ email: value?.email === "yes" ? "yes" : "no", whatsapp: value?.whatsapp === "yes" ? "yes" : "no" }),
}));

const { PUT } = await import("@/app/api/account/profile/route");

const request = (body) => ({
  json: async () => body,
  cookies: { get: () => ({ value: "token" }) },
  headers: new Map([["origin", "https://windeg.com"]]),
});

const ADDRESS = {
  id: "a", firstName: "دعاء", lastName: "إمام", country: "مصر",
  address: "١٢ شارع النيل", apartment: "", city: "سموحة", governorate: "الإسكندرية",
  postalCode: "", phone: "01012345678", isDefault: true,
};

describe("ترتيب حفظ العنوان الافتراضي والملف", () => {
  it("الإضافات بتتحفظ قبل الملف", async () => {
    h.saved.length = 0; h.extrasSaved.length = 0; h.extrasOk = true;
    const response = await PUT(request({ firstName: "دعاء", addresses: [ADDRESS] }));
    expect(response.status).toBe(200);
    expect(h.extrasSaved).toHaveLength(1);
    expect(h.saved).toHaveLength(1);
    expect(h.saved[0].fields).toMatchObject({ city: "سموحة", governorate: "الإسكندرية", address: "١٢ شارع النيل" });
  });

  it("فشل الإضافات: الملف ما بيتكتبش خالص (المرآة ما بتتحركش)", async () => {
    h.saved.length = 0; h.extrasSaved.length = 0; h.extrasOk = false;
    const response = await PUT(request({ firstName: "دعاء", addresses: [ADDRESS] }));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ success: false, error: "not_saved" });
    expect(h.extrasSaved).toHaveLength(1);
    expect(h.saved).toHaveLength(0);
  });

  it("من غير عناوين: الملف بيتحفظ عادي، ومفيش كتابة إضافات", async () => {
    h.saved.length = 0; h.extrasSaved.length = 0; h.extrasOk = true;
    const response = await PUT(request({ firstName: "دعاء", lastName: "إمام" }));
    expect(response.status).toBe(200);
    expect(h.extrasSaved).toHaveLength(0);
    expect(h.saved).toHaveLength(1);
  });
});
