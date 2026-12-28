// ============================================
// 👤 الحساب بعد الدخول — هيكل + تبويب الطلبات
// ============================================
//
// مكوّن سيرفر بيجمّع الهيكل (AccountShell) مع تبويب الطلبات.
// تبويب «الملف الشخصي» في المرحلة دي بطاقة قراءة فقط (الاسم، البريد،
// الهاتف) وزر الخروج؛ التعديل والعناوين والتفضيلات وتغيير البريد في
// المرحلة التالية على نفس الهيكل.

import React from "react";
import AccountShell from "./AccountShell";
import OrdersTab from "./OrdersTab";
import Icon from "./icons";

function avatarFor(name, email) {
  const clean = String(name || "").trim();
  if (clean) return [...clean][0];
  const mail = String(email || "").trim();
  if (mail) return [...mail][0].toUpperCase();
  return "ح";
}

function ProfileCard({ name, email, phone, logout }) {
  return (
    <div>
      <div className="mt-4 rounded-2xl border border-[#E8E8E8] p-4">
        <div className="text-[18px] font-bold">{name || "—"}</div>
        <div className="mt-2 flex items-center gap-2 text-[14px]">
          <Icon name="mail" />
          <span dir="ltr" className="inline-block">{email || "—"}</span>
        </div>
        {phone ? (
          <div className="mt-2 flex items-center gap-2 text-[14px]">
            <Icon name="phone" />
            <span dir="ltr" className="inline-block">{phone}</span>
          </div>
        ) : null}
      </div>
      {logout ? <div className="mt-4 rounded-2xl border border-[#E8E8E8] p-4">{logout}</div> : null}
    </div>
  );
}

export default function SignedInAccount({
  name = "",
  email = "",
  phone = "",
  initialTab = "",
  logout = null,
  ...ordersProps
}) {
  const profileTab = <ProfileCard name={name} email={email} phone={phone} logout={logout} />;
  const ordersTab = <OrdersTab firstName={String(name || "").trim().split(/\s+/)[0] || ""} {...ordersProps} />;

  return (
    <AccountShell
      avatarLetter={avatarFor(name, email)}
      initialTab={initialTab}
      ordersTab={ordersTab}
      profileTab={profileTab}
    />
  );
}
