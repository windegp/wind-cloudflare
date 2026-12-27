import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ session: vi.fn(), get: vi.fn(async () => null) }));
vi.mock("@/lib/serverOrderStore", () => ({ serverOrderStore: { get: h.get, query: async () => [] } }));
vi.mock("@/lib/otpStore", () => ({ readSession: h.session }));
vi.mock("@/lib/customerSession", () => ({ SESSION_COOKIE: "wind_account", sessionIsValid: () => true, verifySessionToken: async () => ({ sessionId: "s" }) }));

import { readAccountEventData, resetAccountEventCache } from "@/lib/accountEventData";
import { cleanProfile, saveProfile, whatsappOffersAllowed } from "@/lib/googleProfile";

const request = { cookies: { get: () => ({ value: "t" }) } };
beforeEach(() => { resetAccountEventCache(); h.get.mockClear(); h.session.mockResolvedValue({ data: { googleSub: "123456", email: "m@x.com" } }); });

describe("كاش بيانات التتبع", () => {
  it("الحدث الثاني لا يعيد قراءة الملف", async () => {
    await readAccountEventData(request);
    const reads = h.get.mock.calls.length;
    await readAccountEventData(request);
    expect(h.get.mock.calls.length).toBe(reads);
  });

  it("تسجيل الخروج يوقف الإرسال فورًا رغم الكاش", async () => {
    await readAccountEventData(request);
    h.session.mockResolvedValue(null);
    expect(await readAccountEventData(request)).toBeNull();
  });
});

describe("بيانات العروض في الأدمن", () => {
  const cardStore = () => {
    let card;
    const store = { get: async (c) => (c === "Customers" && card ? { data: card, version: 1 } : null),
      commit: async (writes) => { for (const w of writes) if (w.collection === "Customers") card = { ...card, ...w.data }; } };
    return { store, card: () => card };
  };
  const session = { method: "google", sub: "123456", email: "m@x.com" };

  it("موافقة صريحة: yes", async () => {
    const { store, card } = cardStore();
    await saveProfile(session, cleanProfile({ offers: "yes", birthdate: "1995-04-02" }), { store });
    expect(card()).toMatchObject({ "WhatsApp Offers": "yes", Birthdate: "1995-04-02" });
  });

  it("رفض صريح: no", async () => {
    const { store, card } = cardStore();
    await saveProfile(session, cleanProfile({ offers: "no" }), { store });
    expect(card()).toMatchObject({ "WhatsApp Offers": "no" });
  });

  it("فاضي: لا تُكتب أي قيمة، والبطاقة تفضل —", async () => {
    const { store, card } = cardStore();
    await saveProfile(session, cleanProfile({ offers: "", birthdate: "1995-04-02" }), { store });
    expect(card()).not.toHaveProperty("WhatsApp Offers");
    expect(card()).toMatchObject({ Birthdate: "1995-04-02" });
    // ولا يُمسح قرار سابق بفارغ.
    await saveProfile(session, cleanProfile({ offers: "yes" }), { store });
    await saveProfile(session, cleanProfile({ offers: "" }), { store });
    expect(card()).toMatchObject({ "WhatsApp Offers": "yes" });
  });

  it("الإرسال التسويقي: yes فقط", () => {
    expect(whatsappOffersAllowed("yes")).toBe(true);
    for (const value of ["no", "", undefined, null, "YES", "true"]) expect(whatsappOffersAllowed(value)).toBe(false);
  });
});
