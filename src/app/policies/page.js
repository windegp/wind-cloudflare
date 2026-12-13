import React from 'react';
import Link from 'next/link';
import './policy-design.css';

export const metadata = {
  title: 'مركز السياسات | WIND Shopping',
  description: 'اطّلع على سياسات WIND Shopping للشحن والتوصيل والاستبدال والاسترجاع، وشروط الخدمة وسياسة الخصوصية.',
  alternates: { canonical: 'https://windeg.com/policies' },
};

const policies = [
  ['01', 'shipping-policy', 'سياسة الشحن والتوصيل', 'Shipping Policy', 'مواعيد التوصيل، المحافظات المشمولة، وتكلفة الشحن.'],
  ['02', 'refund-policy', 'سياسة الاستبدال والاسترجاع', 'Refund Policy', 'شروط استرجاع المنتجات وضمان حقك في تجربة شراء آمنة.'],
  ['03', 'terms-of-service', 'الشروط والأحكام', 'Terms of Service', 'اتفاقية الاستخدام والقواعد العامة للتسوق عبر متجرنا.'],
  ['04', 'privacy-policy', 'سياسة الخصوصية', 'Privacy Policy', 'كيف نحمي بياناتك ونحافظ على سرية معلوماتك الشخصية.'],
];

export default function PoliciesHub() {
  return (
    <div className="wp wp-policies-hub" dir="rtl">
      <div className="wp-shell">
        <nav className="wp-crumbs" aria-label="مسار التصفح">
          <Link href="/">الرئيسية</Link>
          <span className="sep" aria-hidden="true">/</span>
          <span className="cur" aria-current="page">السياسات</span>
        </nav>
        <header className="wp-head">
          <div className="wp-eyebrow" lang="en"><span>WIND SHOPPING · POLICIES</span></div>
          <h1 className="wp-title">مركز السياسات</h1>
          <p className="wp-lead">كل ما تود معرفته حول حقوقك وواجباتنا تجاهك في مكان واحد.</p>
          <div className="wp-meta">
            <span><b>عدد السياسات</b> ٤</span>
            <span><b>الجهة</b> <bdi>WIND Shopping</bdi></span>
            <span><b>التواصل</b> <bdi>info@windeg.com</bdi></span>
          </div>
        </header>
        <div className="wp-grid">
          {policies.map(([number, slug, title, english, description]) => (
            <Link className="wp-card" href={`/policies/${slug}`} key={slug}>
              <span className="n">{number}</span>
              <h2>{title}</h2>
              <span className="en" lang="en" dir="ltr">{english}</span>
              <p>{description}</p>
              <span className="go">اقرأ السياسة</span>
            </Link>
          ))}
        </div>
        <footer className="wp-foot">
          <div className="who"><b>WIND Shopping</b>جميع الحقوق محفوظة © 2026</div>
          <a className="wp-btn" href="mailto:info@windeg.com">تواصل مع فريق الدعم</a>
        </footer>
      </div>
    </div>
  );
}
