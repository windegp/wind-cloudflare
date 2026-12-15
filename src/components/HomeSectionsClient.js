"use client";
import React from 'react';
import dynamic from 'next/dynamic';

// استدعاء المكون الأساسي بشكل ديناميكي لضمان استقرار الموقع على كلاود فلير.
// الـ ssr: false هنا مهمة عشان نضمن إن الداتا تيجي من الـ Client side بدون تعارض.
// المكوّن ده client wrapper بسيط، عشان src/app/page.js يبقى server component
// ويقدر يرسم قسم أدلة الشراء على السيرفر ويبعت البطاقات كـprops.
const HomeSectionsMain = dynamic(() => import("@/components/HomeSectionsMain"), {
  ssr: false,
  loading: () => <div className="bg-[#121212] min-h-screen" />
});

export default function HomeSectionsClient() {
  return <HomeSectionsMain />;
}
