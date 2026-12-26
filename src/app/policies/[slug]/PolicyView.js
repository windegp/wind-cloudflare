"use client";

import React, { useState, useEffect } from 'react';
import { useParams, usePathname } from 'next/navigation';
import { usePageReady, useGlobalLoader } from "@/context/GlobalLoaderContext";
import { getDb } from "@/lib/firebase";
import { doc, getDoc } from "firebase/firestore/lite";
import { policyHtmlFor, withPrivacyAddenda } from "@/lib/policies";

export default function PolicyView() {
  const { slug } = useParams();
  const pathname = usePathname();
  const { signalPageReady } = usePageReady();
  const { isVisible: loaderActive } = useGlobalLoader();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchPolicy = async () => {
      try {
        const docRef = doc(getDb(), "Policies", slug);
        const docSnap = await getDoc(docRef);
        if (docSnap.exists()) {
          setData(docSnap.data());
        }
      } catch (err) { console.error(err); }
      finally { setLoading(false); }
    };
    if (slug) fetchPolicy();
  }, [slug]);

  // Update document title safely when data loads
  useEffect(() => {
    if (data && data.title) {
      document.title = `${data.title} | WIND Shopping`;
    }
  }, [data]);

  // Signal readiness once loading settles, even when no policy document
  // exists, so the global loader never hangs on an empty policy page.
  useEffect(() => {
    if (!loading) {
      signalPageReady();
    }
  }, [loading, data, pathname, signalPageReady, slug]);

  if (loading) return null; // Silent loading - GlobalLoader handles visual feedback

  // المحتوى المحفوظ من الأدمن يعلو على الافتراضي المعتمد (سياسة الشحن).
  const htmlContent = policyHtmlFor(slug, data?.htmlContent, data?.updatedAt);
  // إفصاح سياسة الخصوصية المعتمد (حساب Google وقياس الإعلانات) يُضاف إلى نص
  // الأدمن في القسمين المطلوبين؛ ولا يغيّر قرار الخلفية ولا حالة «محتوى الأدمن».
  const renderedHtml = slug === "privacy-policy" ? withPrivacyAddenda(htmlContent) : htmlContent;
  const hasAdminContent = htmlContent && htmlContent === data?.htmlContent;
  const isEmpty = !htmlContent;
  // الخلفية البيضاء للمحتوى الافتراضي الفعلي أو لحالة الفراغ فقط؛
  // محتوى الأدمن مصمم على خلفية داكنة كما هو.
  const lightBackground = isEmpty || !hasAdminContent;

  return (
    <div className="policy-wrapper" dir="rtl">
      <style jsx>{`
        /* شلنا الفراغات اللي كانت بتخنق التصميم من برة */
        .policy-wrapper {
          background: ${lightBackground ? "#fff" : "#000"};
          min-height: 100vh;
          color: ${lightBackground ? "#1A1A1A" : "#fff"};
          padding: 0; /* تم إزالة الـ padding الكبير */
          font-family: 'Cairo', sans-serif;
          overflow-x: hidden;
        }
        .html-content {
          width: 100%;
        }
        .policy-empty {
          color: #1A1A1A;
          background: #fff;
          text-align: center;
          padding: 64px 20px;
          font-size: 16px;
        }
      `}</style>

      {isEmpty ? (
        <main className="html-content">
          <p className="policy-empty">لا يوجد محتوى متاح حالياً.</p>
        </main>
      ) : (
        /* المحتوى الجاي من الأدمن هيتعرض هنا مباشرة بملء الشاشة */
        <main
          className="html-content"
          dangerouslySetInnerHTML={{ __html: renderedHtml }}
        />
      )}
    </div>
  );
}