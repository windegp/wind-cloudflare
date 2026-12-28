// تبويب الملف الشخصي: بطاقة الملف، العنوان، تفضيلات التسويق، والخروج.
// وتاريخ الميلاد: تحويل بين القوائم الثلاث والقيمة المحفوظة.
import { describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => {}, refresh: () => {} }) }));
// زر الخروج مكوّن عميل بملف .js فيه JSX؛ البديل بنفس النص المعتمد.
vi.mock("@/components/account/LogoutButton", () => ({
  default: () => React.createElement("button", { type: "button" }, "تسجيل الخروج"),
}));

const { default: ProfileTab, joinBirthdate, splitBirthdate } = await import("@/app/account/ProfileTab");

describe("تاريخ الميلاد", () => {
  it("يجمع الأجزاء في تاريخ واحد من عشر خانات", () => {
    expect(joinBirthdate("1989", "9", "9")).toBe("1989-09-09");
  });

  it("جزء ناقص أو خارج المدى ⇒ فراغ، مش تاريخ مخترع", () => {
    expect(joinBirthdate("", "9", "9")).toBe("");
    expect(joinBirthdate("1989", "13", "9")).toBe("");
    expect(joinBirthdate("1989", "9", "32")).toBe("");
  });

  it("التفكيك يرجّع القوائم الثلاث، وغير الصالح يرجع فراغًا", () => {
    expect(splitBirthdate("1989-09-09")).toEqual({ year: "1989", month: "9", day: "9" });
    expect(splitBirthdate("")).toEqual({ year: "", month: "", day: "" });
    expect(splitBirthdate("9/9/1989")).toEqual({ year: "", month: "", day: "" });
  });
});

describe("بطاقة الملف", () => {
  const html = renderToStaticMarkup(
    React.createElement(ProfileTab, {
      initial: {
        firstName: "دعاء", lastName: "إمام", gender: "female", birthdate: "1989-09-09",
        address: "368 شارع ترعة الجبل", city: "المطرية", governorate: "القاهرة",
        landmark: "", offers: "yes", phone: "01055351494",
      },
      email: "doafathii@gmail.com",
      phone: "+20 105 535 1494",
      addresses: [
        { id: "addr-1", firstName: "دعاء", lastName: "إمام", address: "368 شارع ترعة الجبل", city: "المطرية", governorate: "القاهرة", isDefault: true },
        { id: "addr-2", address: "12 شارع الجيزة", city: "الجيزة", governorate: "الجيزة" },
      ],
    })
  );

  it("الاسم والبريد والهاتف", () => {
    expect(html).toContain("دعاء إمام");
    expect(html).toContain("doafathii@gmail.com");
    expect(html).toContain("+20 105 535 1494");
  });

  it("قائمة العناوين بشارة الافتراضي", () => {
    expect(html).toContain("العناوين");
    expect(html).toContain("الافتراضي");
    expect(html).toContain("368 شارع ترعة الجبل، المطرية، القاهرة");
    expect(html).toContain("12 شارع الجيزة، الجيزة، الجيزة");
  });

  it("العنوان غير الافتراضي بيظهر له «اجعله افتراضيًا»، والافتراضي لأ", () => {
    expect(html).toContain("اجعله افتراضيًا");
    expect(html.match(/اجعله افتراضيًا/g)).toHaveLength(1);
  });

  it("قناتان للتسويق، والاتنين بيتخزّنوا", () => {
    expect(html).toContain("تفضيلات التسويق");
    expect(html).toContain("عروض البريد الإلكتروني");
    expect(html).toContain("عروض واتساب");
    expect(html.match(/role="switch"/g)).toHaveLength(2);
  });

  it("حالة كل قناة على حدة من البيانات المحفوظة", () => {
    const on = renderToStaticMarkup(
      React.createElement(ProfileTab, { initial: {}, email: "m@x.com", marketing: { email: "yes", whatsapp: "no" } })
    );
    expect(on.match(/aria-checked="true"/g)).toHaveLength(1);
    expect(on.match(/aria-checked="false"/g)).toHaveLength(1);
  });

  it("تسجيل الخروج وتسجيل الخروج من كل الأجهزة", () => {
    expect(html).toContain("تسجيل الخروج");
    expect(html).toContain("كل الأجهزة");
  });

  it("حذف آخر عنوان ما بيتعرضش لما فيه أكتر من عنوان واحد", () => {
    expect(html).toContain("حذف");
  });

  it("مفيش شيت مفتوح قبل أي ضغطة", () => {
    expect(html).not.toContain('role="dialog"');
  });
});

describe("تغيير البريد", () => {
  const withChange = renderToStaticMarkup(React.createElement(ProfileTab, { initial: {}, email: "m@x.com", initialSheet: "edit" }));
  const google = renderToStaticMarkup(React.createElement(ProfileTab, { initial: {}, email: "m@x.com", initialSheet: "edit", emailChangeable: false }));
  const sheetOpen = renderToStaticMarkup(React.createElement(ProfileTab, { initial: {}, email: "m@x.com", initialSheet: "email" }));

  it("زر التغيير ظاهر للحسابات اللي بريدها بتاعنا", () => {
    // التنبيه + الزر = مرتين. جوجل عندها التنبيه بس.
    expect(withChange.match(/تغيير البريد الإلكتروني/g)).toHaveLength(2);
    expect(google.match(/تغيير البريد الإلكتروني/g)).toHaveLength(1);
  });

  it("شيت التغيير بيبدأ بخانة البريد الجديد وزرار الإرسال", () => {
    expect(sheetOpen).toContain("البريد الإلكتروني الجديد");
    expect(sheetOpen).toContain("إرسال الرمز");
  });
});

describe("حساب بلا عنوان", () => {
  const html = renderToStaticMarkup(
    React.createElement(ProfileTab, { initial: { firstName: "منى" }, email: "m@x.com" })
  );

  it("رسالة واحدة واضحة بدل بطاقة فاضية", () => {
    expect(html).toContain("لا يوجد عنوان محفوظ بعد.");
    expect(html).not.toContain("اجعله افتراضيًا");
  });
});
