// دفتر العناوين: الحد الأقصى، الافتراضي الواحد، وحذف آخر عنوان.
import { describe, expect, it } from "vitest";
import {
  MAX_ADDRESSES,
  addressLine,
  cleanAddress,
  cleanAddressList,
  defaultAddress,
  removeAddress,
  setDefaultAddress,
  upsertAddress,
} from "@/lib/accountAddresses";

const base = { address: "368 شارع ترعة الجبل", city: "المطرية", governorate: "القاهرة", phone: "01055351494" };

describe("تنظيف العنوان", () => {
  it("بلا سطر عنوان ⇒ مفيش عنوان", () => {
    expect(cleanAddress({ city: "القاهرة" })).toBe(null);
    expect(cleanAddress(null)).toBe(null);
  });

  it("بيقصّ المسافات ويولّد معرّف", () => {
    const address = cleanAddress({ ...base, address: "  368 شارع ترعة الجبل  ", firstName: " دعاء " });
    expect(address.address).toBe("368 شارع ترعة الجبل");
    expect(address.firstName).toBe("دعاء");
    expect(address.id).toMatch(/^addr-/);
  });

  it("سطر العرض: العنوان ثم المدينة ثم المحافظة", () => {
    expect(addressLine(cleanAddress(base))).toBe("368 شارع ترعة الجبل، المطرية، القاهرة");
  });
});

describe("قائمة العناوين", () => {
  it("حد أقصى خمسة", () => {
    const many = Array.from({ length: 9 }, (_, index) => ({ ...base, address: `شارع ${index + 1}` }));
    expect(cleanAddressList(many)).toHaveLength(MAX_ADDRESSES);
  });

  it("افتراضي واحد بالظبط: الأول لو مفيش، والأول بس لو فيه أكتر من واحد", () => {
    const list = cleanAddressList([{ ...base, address: "أ" }, { ...base, address: "ب" }]);
    expect(list.filter((row) => row.isDefault)).toHaveLength(1);
    expect(list[0].isDefault).toBe(true);

    const flagged = cleanAddressList([
      { ...base, address: "أ", isDefault: true },
      { ...base, address: "ب", isDefault: true },
    ]);
    expect(flagged.filter((row) => row.isDefault)).toHaveLength(1);
  });

  it("الافتراضي = أول عنوان معلَّم، وإلا الأول", () => {
    expect(defaultAddress([])).toBe(null);
    expect(defaultAddress(cleanAddressList([{ ...base, address: "أ" }])).address).toBe("أ");
  });
});

describe("إضافة وتعديل وحذف", () => {
  it("إضافة عنوان جديد", () => {
    const result = upsertAddress([], { ...base });
    expect(result.ok).toBe(true);
    expect(result.addresses).toHaveLength(1);
    expect(result.addresses[0].isDefault).toBe(true);
  });

  it("تعديل عنوان بنفس المعرّف ما بيضيفش سطر جديد", () => {
    const first = upsertAddress([], { ...base }).addresses;
    const edited = upsertAddress(first, { ...first[0], address: "شارع تاني" });
    expect(edited.addresses).toHaveLength(1);
    expect(edited.addresses[0].address).toBe("شارع تاني");
    expect(edited.addresses[0].id).toBe(first[0].id);
  });

  it("السادس مرفوض", () => {
    let list = [];
    for (let i = 0; i < MAX_ADDRESSES; i += 1) list = upsertAddress(list, { ...base, address: `شارع ${i}` }).addresses;
    const overflow = upsertAddress(list, { ...base, address: "شارع زيادة" });
    expect(overflow.ok).toBe(false);
    expect(overflow.error).toBe("too_many_addresses");
    expect(overflow.addresses).toHaveLength(MAX_ADDRESSES);
  });

  it("حذف آخر عنوان مرفوض", () => {
    const one = upsertAddress([], { ...base }).addresses;
    const result = removeAddress(one, one[0].id);
    expect(result.ok).toBe(false);
    expect(result.error).toBe("last_address");
    expect(result.addresses).toHaveLength(1);
  });

  it("حذف الافتراضي بينقل الصفة", () => {
    const list = upsertAddress(upsertAddress([], { ...base, address: "أ" }).addresses, { ...base, address: "ب" }).addresses;
    const result = removeAddress(list, list[0].id);
    expect(result.ok).toBe(true);
    expect(result.addresses).toHaveLength(1);
    expect(result.addresses[0].isDefault).toBe(true);
  });

  it("تعيين الافتراضي: معرّف غلط مرفوض", () => {
    const list = upsertAddress([], { ...base }).addresses;
    expect(setDefaultAddress(list, "addr-nope").ok).toBe(false);
    const two = upsertAddress(list, { ...base, address: "ب" }).addresses;
    const moved = setDefaultAddress(two, two[1].id);
    expect(moved.ok).toBe(true);
    expect(moved.addresses[1].isDefault).toBe(true);
    expect(moved.addresses[0].isDefault).toBe(false);
  });
});
