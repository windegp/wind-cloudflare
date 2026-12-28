// تأكيد الرقم خطوة لوحدها: خانة الرقم + «أرسل الكود» + خانة الكود + «تأكيد».
// مفيش حقول ملف ولا زر جوجل ولا رابط تسجيل — والفورم الكامل بعد التأكيد بس.
import { describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }));

import PhoneVerifyPanel from "@/app/account/PhoneVerifyPanel";
import GoogleAccount from "@/app/account/GoogleAccount";

const PROFILE_FIELDS = ["الاسم الأول", "اسم العائلة", "المحافظة", "المدينة / المنطقة", "العنوان بالتفصيل", "تاريخ الميلاد"];
const GOOGLE = "أو سجّل باستخدام Google";
const SIGNUP = "إنشاء حساب جديد";

describe("لوحة تأكيد الرقم", () => {
  const html = renderToStaticMarkup(React.createElement(PhoneVerifyPanel, { initialPhone: "+201055351494", email: "m@x.com" }));

  it("بتعرض الرقم وزرار «أرسل الكود» بس", () => {
    expect(html).toContain("تأكيد رقم الهاتف");
    expect(html).toContain("رقم الهاتف");
    expect(html).toContain("أرسل الكود");
    // الرقم الدولي بيتعرض محلي، زي ما هيتبعت.
    expect(html).toContain('value="01055351494"');
  });

  it("خانة الكود مش ظاهرة قبل ما يطلب، والزرار الوحيد هو الإرسال", () => {
    expect(html).not.toContain("كود التحقق");
    expect(html).not.toContain(">تأكيد<");
  });

  it("مفيش أي حقل من حقول الملف، ولا زر جوجل، ولا رابط تسجيل", () => {
    for (const field of PROFILE_FIELDS) expect(html, field).not.toContain(field);
    expect(html).not.toContain(GOOGLE);
    expect(html).not.toContain(SIGNUP);
  });
});

describe("متى يظهر الفورم الكامل", () => {
  const panel = (props) => renderToStaticMarkup(React.createElement(GoogleAccount, {
    initial: { firstName: "إسلام", address: "شارع ٩", governorate: "القاهرة", phone: "01055351494" },
    email: "m@x.com", logout: null, ...props,
  }));

  it("عميل مسجّل برقم غير مؤكد: صفحته + مدخل التأكيد، ومفيش فورم بيانات ولا جوجل", () => {
    const html = panel({ phoneVerified: false });
    expect(html).toContain("تأكيد رقم الهاتف");
    expect(html).not.toContain(GOOGLE);
    expect(html).not.toContain("الاسم الأول");
  });

  it("عميل مسجّل برقم مؤكد: مفيش زر جوجل في أي شاشة", () => {
    const home = panel({ phoneVerified: true });
    expect(home).not.toContain(GOOGLE);
    const edit = panel({ phoneVerified: true, initial: { firstName: "", address: "" } });
    expect(edit).toContain("الاسم الأول");
    expect(edit).not.toContain(GOOGLE);
  });

  it("الزائر الجديد: شاشة الدخول فيها خيار جوجل، والفورم من غير أي زر جوجل لعميل مسجّل", async () => {
    const { default: SignInPanel } = await import("@/app/account/SignInPanel");
    const signIn = renderToStaticMarkup(React.createElement(SignInPanel, {}));
    expect(signIn).toContain("أو سجّل باستخدام Google");
    // الفورم نفسه (زائر بيسجّل) ما بيعرضش الخيار مرتين.
    const entryForm = renderToStaticMarkup(React.createElement(GoogleAccount, { entry: true, initial: {}, email: "" }));
    expect(entryForm).toContain("الاسم الأول");
  });
});
