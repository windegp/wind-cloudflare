// إفصاح سياسة الخصوصية: بطاقتا «الحساب» و«قياس الإعلانات» تُضافان إلى القسمين
// المطلوبين في نص السياسة المنشور، ولا يُسقط النص لو تغيّر التصميم المحفوظ.
import { describe, expect, it } from "vitest";
import { PRIVACY_POLICY_ADDENDA, withPrivacyAddenda } from "@/lib/policies";

// مقتطف حقيقي من نص السياسة المحفوظ (Policies/privacy-policy) للقسمين المعنيين.
const COLLECT = [
  "<section class=\"wp-sec\" id=\"wp-collect\">",
  "        <div class=\"wp-sec-head\"><div class=\"wp-kicker\"><span class=\"wp-num\">02</span><span class=\"bar\"></span><span>Information We Collect</span></div><h2>المعلومات الشخصية التي نجمعها</h2></div>",
  "        <p>نشير بـ \"المعلومات الشخصية\" إلى البيانات التي تحدد هويتك أو يمكن ربطها بك. نحن نجمع الفئات التالية:</p>",
  "        <div class=\"wp-items\">",
  "          <div class=\"wp-item\"><span class=\"n\">01</span><div><h3>تفاصيل الاتصال</h3><p>الاسم، العنوان، عنوان الفواتير، عنوان الشحن، رقم الهاتف، والبريد الإلكتروني <a href=\"mailto:info@windeg.com\"><strong>info@windeg.com</strong></a>.</p></div></div>",
  "          <div class=\"wp-item\"><span class=\"n\">02</span><div><h3>المعلومات المالية</h3><p>تفاصيل المعاملات، وطرق الدفع، وتأكيدات الدفع لضمان عملية شرائية آمنة 100%.</p></div></div>",
  "          <div class=\"wp-item\"><span class=\"n\">03</span><div><h3>معلومات الحساب والمعاملات</h3><p>اسم المستخدم، كلمة المرور، تفضيلاتك، بالإضافة للمنتجات التي شاهدتها أو أضفتها للعربة وتاريخ مشترياتك.</p></div></div>",
  "        </div>",
  "      </section>",
].join("\n");
const SHARING = [
  "<section class=\"wp-sec\" id=\"wp-sharing\">",
  "        <div class=\"wp-sec-head\"><div class=\"wp-kicker\"><span class=\"wp-num\">04</span><span class=\"bar\"></span><span>Data Usage & Sharing</span></div><h2>استخدام ومشاركة بياناتك</h2></div>",
  "        <div class=\"wp-items\">",
  "          <div class=\"wp-item\"><span class=\"n\">01</span><div><h3>تقديم الخدمة والتسويق</h3><p>نستخدم بياناتك لمعالجة المدفوعات، شحن الطلبات، وإرسال العروض الترويجية التي تهمك (يمكنك إلغاء الاشتراك في أي وقت).</p></div></div>",
  "          <div class=\"wp-item\"><span class=\"n\">02</span><div><h3>الأمن ومنع الاحتيال</h3><p>للتحقق من الحسابات وتأمين عمليات الدفع واكتشاف أي نشاط مشبوه لحمايتك.</p></div></div>",
  "          <div class=\"wp-item\"><span class=\"n\">03</span><div><h3>مشاركة محدودة جداً</h3><p>نشارك بياناتك <strong>فقط</strong> مع مقدمي الخدمات (كشركات الشحن وبوابات الدفع) لإتمام طلبك، أو مع الجهات القانونية عند الضرورة القصوى.</p></div></div>",
  "        </div>",
  "      </section>",
].join("\n");

const STORED = [COLLECT, SHARING].join("\n");

const sectionOf = (html, id) => {
  const start = html.indexOf(`id="${id}"`);
  const end = html.indexOf("</section>", start);
  return html.slice(start, end);
};

describe("withPrivacyAddenda", () => {
  it("places the account note inside the collection section", () => {
    const out = withPrivacyAddenda(STORED);
    const section = sectionOf(out, "wp-collect");
    expect(section).toContain("عند تسجيل الدخول بحساب Google نحصل على اسمك وبريدك الإلكتروني لإنشاء حسابك.");
    // داخل القسم نفسه، لا في قسم آخر.
    expect(sectionOf(out, "wp-sharing")).not.toContain("لإنشاء حسابك");
  });

  it("places the ad measurement note inside the usage and sharing section", () => {
    const out = withPrivacyAddenda(STORED);
    const section = sectionOf(out, "wp-sharing");
    expect(section).toContain("نستخدم أدوات شركة Meta وملفات تعريف الارتباط لقياس أداء إعلاناتنا وتحسينها.");
    expect(section).toContain("كما نشارك البريد الإلكتروني ورقم الهاتف والاسم والمدينة بعد تشفيرها، سواء أدخلتها عند الشراء أو كانت محفوظة في حسابك. للاستفسار عن بياناتك أو طلب حذفها تواصل معنا.");
    expect(sectionOf(out, "wp-collect")).not.toContain("قياس أداء إعلاناتنا");
  });

  it("keeps the published policy text untouched", () => {
    const out = withPrivacyAddenda(STORED);
    expect(out).toContain("نشارك بياناتك <strong>فقط</strong> مع مقدمي الخدمات");
    expect(out).toContain("اسم المستخدم، كلمة المرور، تفضيلاتك");
    expect(out.replace(PRIVACY_POLICY_ADDENDA.collect, "")).toContain("تفاصيل الاتصال");
  });

  it("adds both notes at the end when the saved design has no such sections", () => {
    const out = withPrivacyAddenda("<div class=\"wp\"><p>نص قديم</p></div>");
    expect(out).toContain("نص قديم");
    expect(out).toContain("عند تسجيل الدخول بحساب Google");
    expect(out).toContain("نستخدم أدوات شركة Meta");
  });

  it("leaves an empty or missing policy as it is", () => {
    expect(withPrivacyAddenda("")).toBe("");
    expect(withPrivacyAddenda(undefined)).toBeUndefined();
  });
});
