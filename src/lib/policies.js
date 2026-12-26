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

export const SHIPPING_POLICY_HTML = `<style>
/* ==========================================================================
   WIND Shopping — policy pages
   White / black minimal, matching the store's own tokens:
   ink #1A1A1A · body #4A4A4A · muted #8A8A8A · hairline #E8E8E8 · soft #F6F6F6
   Cairo / Tajawal.
   Every selector is scoped to .wp, so nothing outside this block is touched:
   no :root variables, no global resets, no fixed layers, no background that
   reaches the site header or footer.
   ========================================================================== */
.wp{
  --wp-ink:#1A1A1A;
  --wp-body:#4A4A4A;
  --wp-muted:#8A8A8A;
  --wp-line:#E8E8E8;
  --wp-soft:#F6F6F6;
  direction:rtl;
  text-align:right;
  background:#fff;
  color:var(--wp-ink);
  font-family:"Cairo","Tajawal",system-ui,sans-serif;
  font-size:14px;
  line-height:1.9;
  min-height:100vh;
  padding:0 0 72px;
  -webkit-font-smoothing:antialiased;
}
.wp *,.wp *::before,.wp *::after{box-sizing:border-box}
.wp h1,.wp h2,.wp h3,.wp p,.wp ul,.wp li,.wp figure{margin:0;padding:0}
.wp ul{list-style:none}
.wp a{color:inherit;text-decoration:none}
.wp svg{display:block}

.wp-shell{max-width:1080px;margin:0 auto;padding:0 22px}

/* ---- breadcrumb ---- */
.wp-crumbs{display:flex;flex-wrap:wrap;align-items:center;gap:9px;padding:26px 0 0;font-size:11.5px;color:var(--wp-muted)}
.wp-crumbs a:hover{color:var(--wp-ink)}
.wp-crumbs .sep{color:#D6D6D6}
.wp-crumbs .cur{color:var(--wp-ink);font-weight:700}

/* ---- page head ---- */
.wp-head{padding:30px 0 36px}
.wp-eyebrow{display:flex;align-items:center;gap:14px;font-family:"Tajawal","Cairo",sans-serif;font-size:10px;font-weight:700;letter-spacing:.22em;text-transform:uppercase;color:var(--wp-muted)}
.wp-eyebrow::before,.wp-eyebrow::after{content:"";height:1px;width:34px;background:var(--wp-line);flex:0 0 auto}
.wp-title{margin:18px 0 14px;font-size:clamp(26px,4.4vw,40px);font-weight:900;line-height:1.34;letter-spacing:0}
.wp-lead{max-width:620px;font-size:15px;line-height:1.95;color:var(--wp-body)}
.wp-meta{display:flex;flex-wrap:wrap;gap:8px 26px;margin-top:24px;padding-top:16px;border-top:1px solid var(--wp-line);font-size:12px;color:var(--wp-muted)}
.wp-meta b{color:var(--wp-ink);font-weight:800}

/* ---- layout ---- */
.wp-layout{display:grid;grid-template-columns:250px minmax(0,1fr);gap:56px;align-items:start;margin-top:6px}
.wp-side{position:sticky;top:104px}
.wp-toc-label{padding-bottom:12px;border-bottom:1px solid var(--wp-line);font-family:"Tajawal","Cairo",sans-serif;font-size:10px;font-weight:700;letter-spacing:.2em;text-transform:uppercase;color:var(--wp-muted)}
.wp-toc a{display:flex;align-items:baseline;gap:10px;padding:11px 0;border-bottom:1px solid #F2F2F2;font-size:13.5px;color:#5A5A5A;transition:color .18s}
.wp-toc a:hover{color:#000}
.wp-toc a i{font-style:normal;font-family:"Tajawal",sans-serif;font-size:10px;font-weight:700;letter-spacing:.1em;color:#BDBDBD}
.wp-help{margin-top:26px;padding:18px;border-radius:14px;background:var(--wp-soft)}
.wp-help p{font-size:12.5px;line-height:1.85;color:#6B6B6B}
.wp-help a{display:inline-block;margin-top:10px;padding-bottom:2px;border-bottom:1px solid var(--wp-ink);font-size:13px;font-weight:800}

/* ---- sections ---- */
.wp-body{min-width:0}
.wp-sec{margin-top:36px;padding-top:36px;border-top:1px solid var(--wp-line)}
.wp-sec:first-child{margin-top:0;padding-top:0;border-top:0}
.wp-sec-head{margin-bottom:14px}
.wp-kicker{display:flex;align-items:center;gap:10px;margin-bottom:7px;font-family:"Tajawal",sans-serif;font-size:9.5px;font-weight:700;letter-spacing:.18em;text-transform:uppercase;color:#B9B9B9}
.wp-kicker .bar{width:18px;height:1px;background:#DEDEDE}
.wp-sec-head h2{font-size:19px;font-weight:800;line-height:1.55}
.wp-sec p{font-size:14.5px;line-height:1.95;color:var(--wp-body)}
.wp-sec p + p{margin-top:12px}
.wp-sec strong{color:var(--wp-ink);font-weight:800}

/* ---- key / value rows ---- */
.wp-rows{margin-top:2px}
.wp-row{display:flex;align-items:center;justify-content:space-between;gap:18px;padding:13px 0;border-bottom:1px solid #F0F0F0;font-size:14px}
.wp-row:last-child{border-bottom:0}
.wp-row .k{color:#5E5E5E}
.wp-row .v{flex:0 0 auto;font-weight:800;color:var(--wp-ink)}
.wp-row .v.ltr{unicode-bidi:isolate;direction:ltr}

/* ---- numbered items ---- */
.wp-items{display:grid;gap:16px;margin-top:2px}
.wp-item{display:grid;grid-template-columns:26px minmax(0,1fr);gap:12px;align-items:start}
.wp-item .n{padding-top:6px;font-family:"Tajawal",sans-serif;font-size:10.5px;font-weight:700;letter-spacing:.12em;color:#B5B5B5}
.wp-item h3{margin-bottom:2px;font-size:14.5px;font-weight:800;line-height:1.8;color:var(--wp-ink)}
.wp-item p{font-size:13.8px;line-height:1.95;color:var(--wp-body)}

/* ---- note ---- */
.wp-note{margin-top:18px;padding:13px 16px;border-inline-start:2px solid var(--wp-ink);border-radius:10px 0 0 10px;background:var(--wp-soft);font-size:13px;line-height:1.85;color:#5A5A5A}

/* ---- footer of the block ---- */
.wp-foot{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:24px;margin-top:60px;padding-top:28px;border-top:1px solid var(--wp-line)}
.wp-foot .who{font-size:12px;line-height:1.9;color:var(--wp-muted)}
.wp-foot .who b{display:block;margin-bottom:2px;font-size:13px;font-weight:800;color:var(--wp-ink)}
.wp a.wp-btn{display:inline-flex;align-items:center;gap:10px;padding:13px 22px;border-radius:10px;background:var(--wp-ink);color:#fff;font-size:13px;font-weight:800;transition:opacity .18s}
.wp a.wp-btn:hover{opacity:.85;color:#fff}
.wp-more{display:flex;flex-wrap:wrap;gap:8px 20px;margin-top:26px;font-size:12.5px;color:#6B6B6B}
.wp-more span{color:#A8A8A8}
.wp-more a{padding-bottom:1px;border-bottom:1px solid #E2E2E2}
.wp-more a:hover{color:#000;border-color:var(--wp-ink)}

/* ---- hub cards ---- */
.wp-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
.wp-card{position:relative;display:flex;flex-direction:column;gap:10px;padding:26px 24px 24px;border:1px solid var(--wp-line);border-radius:14px;background:#fff;transition:border-color .2s,transform .2s}
.wp-card:hover{border-color:var(--wp-ink)}
.wp-card .n{font-family:"Tajawal",sans-serif;font-size:10.5px;font-weight:700;letter-spacing:.16em;color:#B5B5B5}
.wp-card h2{font-size:17px;font-weight:800;line-height:1.5}
.wp-card .en{font-family:"Tajawal",sans-serif;font-size:9.5px;font-weight:700;letter-spacing:.18em;text-transform:uppercase;color:#C4C4C4}
.wp-card p{font-size:13.2px;line-height:1.9;color:var(--wp-body)}
.wp-card .go{display:inline-flex;align-items:center;gap:8px;margin-top:6px;font-size:12px;font-weight:800}
.wp-card .go::after{content:"";width:16px;height:1px;background:currentColor;transition:width .2s}
.wp-card:hover .go::after{width:26px}

/* ---- mobile ---- */
@media (max-width:900px){
  .wp{padding-bottom:56px}
  .wp-shell{padding:0 18px}
  .wp-crumbs{padding-top:20px}
  .wp-head{padding:24px 0 28px}
  .wp-layout{grid-template-columns:1fr;gap:30px}
  .wp-side{position:static}
  .wp-toc{display:flex;flex-wrap:wrap;gap:8px;padding-top:12px}
  .wp-toc a{padding:8px 13px;border:1px solid var(--wp-line);border-radius:999px;font-size:12px;gap:7px}
  .wp-toc a i{font-size:9px}
  .wp-toc-label{padding-bottom:0;border-bottom:0}
  .wp-help{margin-top:18px}
  .wp-sec{margin-top:28px;padding-top:28px}
  .wp-sec-head h2{font-size:17px}
  .wp-foot{margin-top:44px;flex-direction:column;align-items:stretch;gap:18px}
  .wp-btn{justify-content:center}
  .wp-grid{grid-template-columns:1fr}
}
</style>
<div class="wp">
  <div class="wp-shell">

    <nav class="wp-crumbs" aria-label="مسار التصفح">
      <a href="/">الرئيسية</a><span class="sep">/</span><a href="/policies">السياسات</a><span class="sep">/</span><span class="cur">سياسة الشحن والتوصيل</span>
    </nav>

    <header class="wp-head">
      <div class="wp-eyebrow"><span>WIND SHOPPING · POLICIES</span></div>
      <h1 class="wp-title">سياسة الشحن والتوصيل</h1>
      <p class="wp-lead">يتم توصيل الطلبات إلى جميع المحافظات داخل مصر.</p>
      <div class="wp-meta"><span><b>القسم</b> السياسات</span><span><b>الجهة</b> WIND Shopping</span><span><b>التواصل</b> <a href="https://wa.me/201055737110" target="_blank" rel="noopener noreferrer">واتساب</a></span></div>
    </header>

    <div class="wp-layout">

      <aside class="wp-side">
        <div class="wp-toc-label">محتويات الصفحة</div>
        <nav class="wp-toc" aria-label="محتويات الصفحة">
          <a href="#wp-cost"><i>01</i>مصاريف الشحن</a>
          <a href="#wp-time"><i>02</i>مدة التوصيل</a>
          <a href="#wp-prep"><i>03</i>تجهيز الطلب</a>
          <a href="#wp-tracking"><i>04</i>تتبع الطلب</a>
          <a href="#wp-payment"><i>05</i>طرق الدفع</a>
          <a href="#wp-receiving"><i>06</i>الاستلام</a>
          <a href="#wp-returns"><i>07</i>الإرجاع والاستبدال</a>
          <a href="#wp-help-sec"><i>08</i>للاستفسار عن الطلب</a>
        </nav>
        <div class="wp-help">
          <p>لديك سؤال عن السياسة أو عن طلبك؟ تواصل معنا عبر واتساب، وسيتم الرد في أقرب وقت.</p>
          <a href="https://wa.me/201055737110" target="_blank" rel="noopener noreferrer">واتساب</a>
        </div>
      </aside>

      <div class="wp-body">
      <section class="wp-sec" id="wp-cost">
        <div class="wp-sec-head"><div class="wp-kicker"><span class="wp-num">01</span><span class="bar"></span><span>Shipping Cost</span></div><h2>مصاريف الشحن</h2></div>
        <p>تظهر مصاريف الشحن في صفحة الدفع قبل إتمام الطلب مع الإجمالي النهائي، فلا توجد مصاريف إضافية عند الاستلام.</p>
      </section>
      <section class="wp-sec" id="wp-time">
        <div class="wp-sec-head"><div class="wp-kicker"><span class="wp-num">02</span><span class="bar"></span><span>Delivery Time</span></div><h2>مدة التوصيل</h2></div>
        <p>مدة التوصيل من 2 إلى 5 أيام عمل.</p>
      </section>
      <section class="wp-sec" id="wp-prep">
        <div class="wp-sec-head"><div class="wp-kicker"><span class="wp-num">03</span><span class="bar"></span><span>Order Preparation</span></div><h2>تجهيز الطلب</h2></div>
        <p>يتم تجهيز الطلب بعد تأكيده، ويشمل ذلك مراجعة القطع وتغليفها بعناية قبل تسليمها إلى شركة الشحن.</p>
      </section>
      <section class="wp-sec" id="wp-tracking">
        <div class="wp-sec-head"><div class="wp-kicker"><span class="wp-num">04</span><span class="bar"></span><span>Order Tracking</span></div><h2>تتبع الطلب</h2></div>
        <p>يمكن تتبع حالة الطلب في أي وقت من <a href="/track-order"><strong>صفحة تتبع الطلب</strong></a> في الموقع.</p>
      </section>
      <section class="wp-sec" id="wp-payment">
        <div class="wp-sec-head"><div class="wp-kicker"><span class="wp-num">05</span><span class="bar"></span><span>Payment Methods</span></div><h2>طرق الدفع</h2></div>
        <p>يتاح الدفع عند الاستلام، أو ببطاقة الائتمان، أو عبر المحافظ الإلكترونية، مع خطط تقسيط مرنة.</p>
      </section>
      <section class="wp-sec" id="wp-receiving">
        <div class="wp-sec-head"><div class="wp-kicker"><span class="wp-num">06</span><span class="bar"></span><span>Receiving</span></div><h2>الاستلام</h2></div>
        <p>يُرجى التأكد من عنوان التوصيل ورقم الهاتف عند إتمام الطلب، حتى يصل المندوب بسهولة. وإذا تعذر الوصول، يتم التواصل لتحديد موعد آخر للتسليم. ويمكن معاينة المنتج عند التسليم.</p>
      </section>
      <section class="wp-sec" id="wp-returns">
        <div class="wp-sec-head"><div class="wp-kicker"><span class="wp-num">07</span><span class="bar"></span><span>Returns & Exchange</span></div><h2>الإرجاع والاستبدال</h2></div>
        <p>يمكن إرجاع أو استبدال أي قطعة خلال 14 يومًا من الاستلام، بشرط أن تكون بحالتها الأصلية. وفي حالة وجود عيب في القطعة، تمتد المدة إلى 30 يومًا. مصاريف شحن الإرجاع أو الاستبدال لتغيير الاختيار تكون على العميل، أما في حالة العيب فالإرجاع مجاني.</p>
      </section>
      <section class="wp-sec" id="wp-help-sec">
        <div class="wp-sec-head"><div class="wp-kicker"><span class="wp-num">08</span><span class="bar"></span><span>Order Enquiries</span></div><h2>للاستفسار عن الطلب</h2></div>
        <p>يمكن التواصل معنا عبر <a href="https://wa.me/201055737110" target="_blank" rel="noopener noreferrer"><strong>واتساب</strong></a>، وسيتم الرد في أقرب وقت.</p>
      </section>
      </div>

    </div>

    <footer class="wp-foot">
      <div class="who">
        <b>WIND Shopping</b>
        جميع الحقوق محفوظة © 2026
      </div>
      <a class="wp-btn" href="https://wa.me/201055737110" target="_blank" rel="noopener noreferrer">تواصل عبر واتساب <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg></a>
    </footer>

      <div class="wp-more"><span>سياسات أخرى</span><a href="/policies/refund-policy">الاسترجاع والاستبدال</a><a href="/policies/terms-of-service">الشروط والأحكام</a><a href="/policies/privacy-policy">سياسة الخصوصية</a></div>
  </div>
</div>
`;

export const DEFAULT_POLICY_HTML = {
  "shipping-policy": SHIPPING_POLICY_HTML,
};

// ============================================================================
// إفصاح سياسة الخصوصية: بيانات حساب Google وقياس الإعلانات
// ----------------------------------------------------------------------------
// النص المعتمد من إسلام (٢٦ ديسمبر ٢٠٢٦) يُضاف إلى سياسة الخصوصية **المنشورة**
// في القسمين المطلوبين: «المعلومات الشخصية التي نجمعها» و«استخدام ومشاركة
// بياناتك». نص السياسة نفسه محفوظ في Policies/privacy-policy من الأدمن، ولا
// ننسخه هنا: نضيف البطاقتين عند العرض، فيبقى نص الأدمن هو الأساس وأي تعديل
// لاحق منه يظل قائمًا. ولو تغيّر تصميم النص المحفوظ ولم نجد القسمين، لا يُسقط
// النص: يُضاف في نهاية الصفحة (فشل مقفول: الإفصاح يظهر دائمًا).
// ============================================================================
const addendumItem = (n, title, body) =>
  `<div class="wp-item"><span class="n">${n}</span><div><h3>${title}</h3><p>${body}</p></div></div>`;

export const PRIVACY_POLICY_ADDENDA = {
  // قسم «المعلومات الشخصية التي نجمعها» (id="wp-collect").
  collect: addendumItem("04", "الحساب",
    "عند تسجيل الدخول بحساب Google نحصل على اسمك وبريدك الإلكتروني لإنشاء حسابك."),
  // قسم «استخدام ومشاركة بياناتك» (id="wp-sharing").
  sharing: addendumItem("04", "قياس الإعلانات",
    "نستخدم أدوات شركة Meta وملفات تعريف الارتباط لقياس أداء إعلاناتنا وتحسينها. ونشارك معها بيانات عن تصفحك ومشترياتك، وبيانات الجهاز وعنوان IP. كما نشارك البريد الإلكتروني ورقم الهاتف والاسم والمدينة بعد تشفيرها، سواء أدخلتها عند الشراء أو كانت محفوظة في حسابك. للاستفسار عن بياناتك أو طلب حذفها تواصل معنا."),
};

// يُدخل البطاقة قبل إغلاق قائمة البطاقات داخل القسم المطلوب.
function insertIntoSection(html, sectionId, block) {
  const start = html.indexOf(`id="${sectionId}"`);
  if (start === -1) return null;
  const end = html.indexOf("</section>", start);
  if (end === -1) return null;
  const cut = start + html.slice(start, end).lastIndexOf("</div>");
  if (cut <= start) return null;
  return `${html.slice(0, cut)}${block}
        ${html.slice(cut)}`;
}

/** نص سياسة الخصوصية كما يُعرض: نص الأدمن + الإفصاح المعتمد في مكانه. */
export function withPrivacyAddenda(html) {
  if (typeof html !== "string" || !html.trim()) return html;
  const placed = [];
  let out = html;
  for (const [sectionId, block] of [
    ["wp-collect", PRIVACY_POLICY_ADDENDA.collect],
    ["wp-sharing", PRIVACY_POLICY_ADDENDA.sharing],
  ]) {
    const next = insertIntoSection(out, sectionId, block);
    if (next) out = next;
    else placed.push(block);
  }
  if (!placed.length) return out;
  // تصميم محفوظ بلا هذين القسمين: النص يظهر في نهاية الصفحة بدل أن يضيع.
  return `${out}
<div class="wp" dir="rtl"><div class="wp-shell"><div class="wp-items">${placed.join("")}</div></div></div>`;
}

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
