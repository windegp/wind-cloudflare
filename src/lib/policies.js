// سياسات المتجر: المحتوى الافتراضي المعتمد لصفحة سياسة الشحن،
// ويعلو عليه أي محتوى محفوظ في Firestore (Policies/{slug}) من الأدمن.
// النص معتمد من إسلام 2026-12-15، بالعربية الرسمية المهنية،
// وروابط «صفحة تتبع الطلب» و«واتساب» قابلة للضغط بطلبه صراحة.

export const POLICY_SLUGS = [
  "shipping-policy",
  "refund-policy",
  "terms-of-service",
  "privacy-policy",
];

export const SHIPPING_POLICY_HTML = `<section dir="rtl" style="max-width:820px;margin:0 auto;padding:48px 20px 64px;font-family:'Cairo',sans-serif;color:#1A1A1A;line-height:1.95">
<h1 style="font-size:28px;font-weight:800;margin:0 0 14px">سياسة الشحن والتوصيل</h1>
<p style="margin:0 0 8px;color:#444">يتم توصيل الطلبات إلى جميع المحافظات داخل مصر.</p>
<h2 style="font-size:19px;font-weight:800;margin:28px 0 8px;border-right:3px solid #1A1A1A;padding-right:10px">مصاريف الشحن</h2>
<p style="margin:0;color:#444">تظهر مصاريف الشحن في صفحة الدفع قبل إتمام الطلب مع الإجمالي النهائي، فلا توجد مصاريف إضافية عند الاستلام.</p>
<h2 style="font-size:19px;font-weight:800;margin:28px 0 8px;border-right:3px solid #1A1A1A;padding-right:10px">مدة التوصيل</h2>
<p style="margin:0;color:#444">مدة التوصيل من يومي عمل إلى خمسة أيام عمل.</p>
<h2 style="font-size:19px;font-weight:800;margin:28px 0 8px;border-right:3px solid #1A1A1A;padding-right:10px">تجهيز الطلب</h2>
<p style="margin:0;color:#444">يتم تجهيز الطلب بعد تأكيده، ويشمل ذلك مراجعة القطع وتغليفها بعناية قبل تسليمها إلى شركة الشحن.</p>
<h2 style="font-size:19px;font-weight:800;margin:28px 0 8px;border-right:3px solid #1A1A1A;padding-right:10px">تتبع الطلب</h2>
<p style="margin:0;color:#444">يمكن تتبع حالة الطلب في أي وقت من <a href="/track-order" style="color:#1A1A1A;font-weight:700;text-decoration:underline;text-underline-offset:4px">صفحة تتبع الطلب</a> في الموقع.</p>
<h2 style="font-size:19px;font-weight:800;margin:28px 0 8px;border-right:3px solid #1A1A1A;padding-right:10px">طرق الدفع</h2>
<p style="margin:0;color:#444">يتاح الدفع عند الاستلام، أو ببطاقة الائتمان، أو عبر المحافظ الإلكترونية، مع خطط تقسيط مرنة.</p>
<h2 style="font-size:19px;font-weight:800;margin:28px 0 8px;border-right:3px solid #1A1A1A;padding-right:10px">الاستلام</h2>
<p style="margin:0;color:#444">يُرجى التأكد من عنوان التوصيل ورقم الهاتف عند إتمام الطلب، حتى يصل المندوب بسهولة. وإذا تعذر الوصول، يتم التواصل لتحديد موعد آخر للتسليم. ويمكن معاينة المنتج عند التسليم.</p>
<h2 style="font-size:19px;font-weight:800;margin:28px 0 8px;border-right:3px solid #1A1A1A;padding-right:10px">الإرجاع والاستبدال</h2>
<p style="margin:0;color:#444">يمكن إرجاع أو استبدال أي قطعة خلال أربعة عشر يومًا من الاستلام، بشرط أن تكون بحالتها الأصلية. وفي حالة وجود عيب في القطعة، تمتد المدة إلى ثلاثين يومًا. مصاريف شحن الإرجاع أو الاستبدال لتغيير الاختيار تكون على العميل، أما في حالة العيب فالإرجاع مجاني.</p>
<h2 style="font-size:19px;font-weight:800;margin:28px 0 8px;border-right:3px solid #1A1A1A;padding-right:10px">للاستفسار عن الطلب</h2>
<p style="margin:0;color:#444">يمكن التواصل معنا عبر <a href="https://wa.me/201055737110" target="_blank" rel="noopener noreferrer" style="color:#1A1A1A;font-weight:700;text-decoration:underline;text-underline-offset:4px">واتساب</a>، وسيتم الرد في أقرب وقت.</p>
</section>`;

export const DEFAULT_POLICY_HTML = {
  "shipping-policy": SHIPPING_POLICY_HTML,
};

// لحظة اعتماد النص المعدل (بدون مبلغ شحن) من إسلام 2026-12-15.
// أي محتوى محفوظ قبلها أو بدون updatedAt محتوى قديم يعلو عليه المعتمد،
// وأي حفظ جديد من الأدمن بعدها يكتب updatedAt أحدث فيعلو كالمعتاد.
export const APPROVED_POLICY_AT = "2026-12-15T17:25:00.000Z";

export function policyHtmlFor(slug, storedHtml, updatedAt) {
  const fallback = DEFAULT_POLICY_HTML[slug] || "";
  if (typeof storedHtml === "string" && storedHtml.trim()) {
    if (fallback) {
      const savedAt = typeof updatedAt === "string" ? Date.parse(updatedAt) : NaN;
      if (!Number.isFinite(savedAt) || savedAt <= Date.parse(APPROVED_POLICY_AT)) return fallback;
    }
    return storedHtml;
  }
  return fallback;
}

export function validatePolicyPayload(body) {
  const slug = typeof body?.slug === "string" ? body.slug.trim().toLowerCase() : "";
  if (!POLICY_SLUGS.includes(slug)) return { error: "invalid_slug" };
  const htmlContent = typeof body?.htmlContent === "string" ? body.htmlContent : "";
  if (htmlContent.length > 200000) return { error: "content_too_large" };
  return { slug, htmlContent };
}
