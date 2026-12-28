// عنوان الحساب لازم يطلع بنفس حقول الشيك أوت بالحرف، عشان بوسطة يقرا
// من الحساب نفس اللي بيقراه من الطلب.
import { describe, expect, it } from "vitest";
import { SHIPPING_ADDRESS_FIELDS, areaSelection, shippingAddressFields } from "@/lib/addressFields";

const AREA = { name: "المعادي", governorate: "القاهرة", bostaCityId: "x" };

describe("اشتقاق عنوان الشحنة من اختيار المنطقة", () => {
  it("نفس الاشتقاق المستخدم في الشيك أوت: city = name و governorate = governorate", () => {
    // الشيك أوت: onPick يضع city = area.name و governorate = area.governorate
    expect(areaSelection(AREA)).toEqual({ city: "المعادي", governorate: "القاهرة" });
  });

  it("الحقول الثلاثة بأسماء بوسطة نفسها", () => {
    expect(SHIPPING_ADDRESS_FIELDS).toEqual({
      address: "Shipping Address1",
      city: "Shipping City",
      province: "Shipping Province",
    });
    const picked = areaSelection(AREA);
    expect(shippingAddressFields({ address: " ١٢ شارع ٩ ", ...picked })).toEqual({
      "Shipping Address1": "١٢ شارع ٩",
      "Shipping City": "المعادي",
      "Shipping Province": "القاهرة",
    });
  });

  it("منطقة بلا محافظة ما بتكتبش محافظة غلط", () => {
    const fields = shippingAddressFields({ address: "", city: "٦ أكتوبر", governorate: "" });
    expect(fields["Shipping City"]).toBe("٦ أكتوبر");
    expect(fields["Shipping Province"]).toBe("");
  });
});
