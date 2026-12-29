// رقم العنوان الافتراضي بينعكس على `profile.phone` اللي الشيك آوت بيقراه.
// الرقم الغريب ما بيكتبش فوق قيمة موجودة وما بيوقفش الحفظ.
import { describe, expect, it } from "vitest";
import { mergeDefaultAddressIntoProfile } from "@/lib/accountAddresses";

const row = (extra = {}) => ({
  id: "a", firstName: "دعاء", lastName: "إمام", country: "مصر",
  address: "١٢ شارع النيل", apartment: "", city: "سموحة", governorate: "الإسكندرية",
  postalCode: "", phone: "01055351494", isDefault: true, ...extra,
});

describe("رقم العنوان الافتراضي", () => {
  it("حفظ صف افتراضي برقم بينسخه على الملف", () => {
    const merged = mergeDefaultAddressIntoProfile({ phone: "" }, [row()]);
    expect(merged.phone).toBe("01055351494");
  });

  it("تعديل رقم الصف الافتراضي بيحدّث الملف", () => {
    const before = mergeDefaultAddressIntoProfile({}, [row()]);
    const after = mergeDefaultAddressIntoProfile({ ...before }, [row({ phone: "01055351495" })]);
    expect(before.phone).toBe("01055351494");
    expect(after.phone).toBe("01055351495");
  });

  it("رقم فاضي ما بيمسحش رقمًا معروف", () => {
    const merged = mergeDefaultAddressIntoProfile({ phone: "01055351494" }, [row({ phone: "" })]);
    expect(merged.phone).toBe("01055351494");
  });

  it("رقم غير صالح ما بيتكتبش (وما بيوقفش الحفظ)", () => {
    const merged = mergeDefaultAddressIntoProfile({ phone: "01055351494" }, [row({ phone: "12345" })]);
    expect(merged.phone).toBe("01055351494");
    expect(merged.city).toBe("سموحة");
  });

  it("الصف مش الافتراضي ما بيغيّرش الرقم لو فيه صف افتراضي", () => {
    const merged = mergeDefaultAddressIntoProfile({}, [
      row({ id: "a", isDefault: false, phone: "01055351494" }),
      row({ id: "b", isDefault: true, phone: "01055351495" }),
    ]);
    expect(merged.phone).toBe("01055351495");
  });
});
