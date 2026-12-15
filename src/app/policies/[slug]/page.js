"use client";

import React, { useState, useEffect } from 'react';
import { useParams, usePathname } from 'next/navigation';
import { usePageReady, useGlobalLoader } from "@/context/GlobalLoaderContext";
import { getDb } from "@/lib/firebase";
import { doc, getDoc } from "firebase/firestore/lite";
import { policyHtmlFor } from "@/lib/policies";

export default function DynamicPolicyPage() {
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

  // Signal readiness when policy data loads (FIX: add pathname to ensure re-trigger on navigation)
  useEffect(() => {
    if (!loading && (data || policyHtmlFor(slug, null))) {
      signalPageReady();
    }
  }, [loading, data, pathname, signalPageReady, slug]);

  if (loading) return null; // Silent loading - GlobalLoader handles visual feedback

  // المحتوى المحفوظ من الأدمن يعلو على الافتراضي المعتمد (سياسة الشحن).
  const htmlContent = policyHtmlFor(slug, data?.htmlContent);
  const usingDefault = !(typeof data?.htmlContent === "string" && data.htmlContent.trim());

  return (
    <div className="policy-wrapper" dir="rtl">
      <style jsx>{`
        /* شلنا الفراغات اللي كانت بتخنق التصميم من برة */
        .policy-wrapper {
          background: ${usingDefault ? "#fff" : "#000"};
          min-height: 100vh;
          color: #fff;
          padding: 0; /* تم إزالة الـ padding الكبير */
          font-family: 'Cairo', sans-serif;
          overflow-x: hidden;
        }
        .html-content {
          width: 100%;
        }
      `}</style>

      {/* المحتوى الجاي من الأدمن هيتعرض هنا مباشرة بملء الشاشة */}
      <main 
        className="html-content"
        dangerouslySetInnerHTML={{ __html: htmlContent || "<p className='text-center mt-10'>لا يوجد محتوى متاح حالياً.</p>" }} 
      />
    </div>
  );
}