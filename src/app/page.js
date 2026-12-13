import React from 'react';
import HomeSectionsMain from "@/components/HomeSectionsMain";

// الصفحة الرئيسية كانت client-only (dynamic ssr:false): أي تأخير/فشل في JS أو
// /api/homepage كان بيخلي الزائر (وجوجل) قدام شاشة تحميل فاضية. دلوقتي الهيكل
// بيترندر على السيرفر، والداتا بتكمل من العميل زي ما هي.
export default function Home() {
  return <HomeSectionsMain />;
}
