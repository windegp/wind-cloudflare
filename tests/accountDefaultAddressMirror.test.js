// العنوان الافتراضي في دفتر العناوين بيتنسخ على حقول الملف عشان الشيك آوت
// يلاقيه في القراءة الوحيدة اللي بيعملها. القواعد هنا: الصف الافتراضي هو
// isDefault وإلا أول صف، والقيم الفاضية ما بتمسحش قيمة موجودة.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { defaultAddressRow, mergeDefaultAddressIntoProfile } from "@/lib/accountAddresses";

const route = readFileSync(new URL("../src/app/api/account/profile/route.js", import.meta.url), "utf8");

const row = (id, city, governorate, extra = {}) => ({
  id, firstName: "أحمد", lastName: "علي", country: "مصر",
  address: "١٢ شارع النيل", apartment: "", city, governorate, postalCode: "", phone: "01012345678",
  isDefault: false, ...extra,
});

describe("defaultAddressRow", () => {
  it("بيختار الصف المعلَّم افتراضي", () => {
    const list = [row("a", "القاهرة", "القاهرة"), row("b", "سموحة", "الإسكندرية", { isDefault: true })];
    expect(defaultAddressRow(list).id).toBe("b");
  });

  it("من غير صف افتراضي: أول صف", () => {
    const list = [row("a", "القاهرة", "القاهرة"), row("b", "سموحة", "الإسكندرية")];
    expect(defaultAddressRow(list).id).toBe("a");
  });

  it("قايمة فاضية: مفيش صف", () => {
    expect(defaultAddressRow([])).toBe(null);
    expect(defaultAddressRow(null)).toBe(null);
  });
});

describe("mergeDefaultAddressIntoProfile", () => {
  it("الحفظ بينسخ المدينة والمحافظة والعنوان والعلامة على الملف", () => {
    const merged = mergeDefaultAddressIntoProfile(
      { firstName: "أحمد", city: "", governorate: "", address: "", landmark: "" },
      [row("a", "سموحة", "الإسكندرية", { isDefault: true, landmark: "أمام المسجد" })],
    );
    expect(merged).toMatchObject({ city: "سموحة", governorate: "الإسكندرية", address: "١٢ شارع النيل", landmark: "أمام المسجد" });
    expect(merged.firstName).toBe("أحمد");
  });

  it("تعديل الصف الافتراضي بيحدّث النسخة في الملف", () => {
    const before = mergeDefaultAddressIntoProfile({}, [row("a", "سموحة", "الإسكندرية", { isDefault: true })]);
    const after = mergeDefaultAddressIntoProfile({ ...before }, [row("a", "الدقي", "الجيزة", { isDefault: true })]);
    expect(before.city).toBe("سموحة");
    expect(after).toMatchObject({ city: "الدقي", governorate: "الجيزة" });
  });

  it("مسح الافتراضي بيسيب آخر قيمة معروفة بدل ما يفضّي الملف", () => {
    const known = { city: "سموحة", governorate: "الإسكندرية", address: "١٢ شارع النيل", landmark: "" };
    expect(mergeDefaultAddressIntoProfile({ ...known }, [])).toMatchObject(known);
    expect(mergeDefaultAddressIntoProfile({ ...known }, null)).toMatchObject(known);
  });

  it("صف ناقص ما بيمسحش حقولًا معروفة", () => {
    const known = { city: "سموحة", governorate: "الإسكندرية", address: "١٢ شارع النيل", landmark: "أمام المسجد" };
    const merged = mergeDefaultAddressIntoProfile({ ...known }, [row("a", "المعادي", "", { isDefault: true, address: "", landmark: "" })]);
    expect(merged.city).toBe("المعادي");
    expect(merged.governorate).toBe("الإسكندرية");
    expect(merged.address).toBe("١٢ شارع النيل");
    expect(merged.landmark).toBe("أمام المسجد");
  });

  it("ما بيعدّلش الكائن الأصلي", () => {
    const fields = { city: "" };
    mergeDefaultAddressIntoProfile(fields, [row("a", "سموحة", "الإسكندرية")]);
    expect(fields.city).toBe("");
  });
});

describe("المسار بيستخدم النسخ في نفس الكتابة", () => {
  it("بينسخ قبل الحفظ وبيتحقق بـcleanProfile", () => {
    expect(route).toContain("mergeDefaultAddressIntoProfile(fields, nextAddresses)");
    expect(route).toContain("cleanProfile(mergeDefaultAddressIntoProfile");
    expect(route).toContain("fields: fieldsToSave");
    expect(route).toContain("await saveProfile(session, fieldsToSave);");
  });

  it("مفيش قراءة زيادة ولا كتابة زيادة", () => {
    // نفس حفظ الملف ونفس حفظ الإضافات اللي كانوا موجودين
    const put = route.slice(route.indexOf("export async function PUT"));
    expect(put.split("await saveProfileExtras(").length - 1).toBe(1);
    expect(put.split("await readProfileExtras(").length - 1).toBe(1);
  });
});
