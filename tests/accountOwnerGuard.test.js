// رقم أعيد تدويره: صاحبه الجديد لا يرى طلبات ولا بيانات صاحبه القديم.
import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/serverOrderStore", () => ({ serverOrderStore: {} }));
import { resolveIdentity } from "@/lib/accountIdentity";
import { readProfile } from "@/lib/googleProfile";

const PHONE = "01000000000";
const store = (profile) => ({
  get: async (collection) => (collection === "WindAccountPhone" && profile ? { data: profile, version: 1 } : null),
  query: async (_c, { filters: [f] }) => (f.field === "Phone" && f.value === PHONE ? [{ id: "old@x.com", data: { Phone: PHONE, Email: "old@x.com" } }] : []),
});
const OLD = { ownerEmail: "old@x.com", email: "old@x.com", firstName: "صاحب قديم", address: "عنوانه" };

describe("حماية الرقم المعاد تدويره", () => {
  it("تأكيد بلا بريد لا يفتح طلبات القديم", async () => {
    for (const profile of [OLD, null]) {
      const result = await resolveIdentity({ phone: PHONE, email: "", phoneVerified: true, store: store(profile) });
      expect(result.showOrders).toBe(false);
    }
  });

  it("بريد مختلف أو فارغ لا يقرأ بيانات القديم", async () => {
    for (const email of ["new@x.com", ""]) {
      const profile = await readProfile({ method: "phone", phone: PHONE, email }, { store: store(OLD) });
      expect(profile).toMatchObject({ firstName: "", address: "", phone: PHONE });
    }
  });

  it("صاحب الحساب نفسه، والجلسات القديمة قبل هذا التغيير، كما هم", async () => {
    expect((await resolveIdentity({ phone: PHONE, email: "old@x.com", phoneVerified: true, store: store(OLD) })).showOrders).toBe(true);
    expect((await resolveIdentity({ phone: PHONE, phoneVerified: true, store: store(null) })).showOrders).toBe(true);
    expect((await readProfile({ method: "phone", phone: PHONE, email: "old@x.com" }, { store: store(OLD) })).address).toBe("عنوانه");
  });
});

describe("البوابة بتقارن البريد المحفوظ مع الملف، مش ownerEmail", () => {
  it("saved.email قديم و ownerEmail جديد ⇒ ملف فاضي (المالك اتغيّر)", async () => {
    // نفس المستند: بيانات مكتوبة ببريد صاحب قديم، و`ownerEmail` اتحرك للجديد
    // عند التحقق الأخير. البوابة لازم تقرأ `saved.email` وتقفل.
    const profile = { ownerEmail: "new@x.com", email: "old@x.com", firstName: "صاحب قديم", address: "عنوانه" };
    const result = await readProfile({ method: "phone", phone: PHONE, email: "new@x.com" }, { store: store(profile) });
    expect(result).toMatchObject({ firstName: "", address: "", phone: PHONE });
  });

  it("saved.email مطابق للجلسة ⇒ الملف بيظهر عادي", async () => {
    const profile = { ownerEmail: "new@x.com", email: "old@x.com", firstName: "صاحب قديم", address: "عنوانه" };
    const result = await readProfile({ method: "phone", phone: PHONE, email: "old@x.com" }, { store: store(profile) });
    expect(result).toMatchObject({ firstName: "صاحب قديم", address: "عنوانه" });
  });
});
