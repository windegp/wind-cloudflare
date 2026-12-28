// ============================================
// 👤 الحساب بعد الدخول — هيكل + تبويب الطلبات
// ============================================
//
// مكوّن سيرفر بيجمّع الهيكل (AccountShell) مع تبويبَي الطلبات والملف
// الشخصي. بيانات الملف بتوصل جاهزة من الصفحة، والتبويب نفسه مكوّن عميل
// بيمسك الشيتات والحفظ.

import React from "react";
import AccountShell from "./AccountShell";
import OrdersTab from "./OrdersTab";
import ProfileTab from "./ProfileTab";

function avatarFor(name, email) {
  const clean = String(name || "").trim();
  if (clean) return [...clean][0];
  const mail = String(email || "").trim();
  if (mail) return [...mail][0].toUpperCase();
  return "ح";
}

export default function SignedInAccount({
  name = "",
  email = "",
  phone = "",
  profile = null,
  addresses = [],
  marketing = null,
  emailChangeable = true,
  initialSheet = "",
  initialTab = "",
  logout = null,
  ...ordersProps
}) {
  const profileTab = (
    <ProfileTab
      initial={profile || {}}
      email={email}
      phone={phone}
      addresses={addresses}
      marketing={marketing}
      emailChangeable={emailChangeable}
      initialSheet={initialSheet}
      logout={logout}
    />
  );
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
