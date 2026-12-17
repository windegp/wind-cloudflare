import GuidesPager from "./GuidesPager";

// قسم «دليل الشراء» في الصفحة الرئيسية — آخر قسم قبل الفوتر مباشرة.
// يُرسم على السيرفر (العناوين في HTML الرئيسية)، ويستقبل بطاقات فقط
// (slug/title/excerpt/images)؛ نصوص الأدلة الكاملة لا تصل للمتصفح.
// التصميم: قالب رمادي زي قسم التقييمات (#F5F5F5) يحتضن العنوان
// وجواه قالب أبيض فيه بطاقات المواضيع زي ما هي.
export default function GuidesSection({ guides = [], section }) {
  if (!guides.length) return null;
  const title = section?.title || "دليل الشراء";
  const subtitle = section?.subtitle ?? "موضوعات قد تساعدك";

  return (
    <section className="bg-[#F5F5F5] py-10 md:py-14" aria-label={title}>
      <div className="max-w-6xl mx-auto px-4 md:px-8">
        <div className="flex items-center justify-between gap-3 px-1 md:px-[2px] mb-4">
          <h2 className="text-[#1A1A1A] text-xl font-bold font-cairo">{title}</h2>
          {subtitle && (
            <span className="text-[#777777] text-[11px] font-tajawal">{subtitle}</span>
          )}
        </div>
        <div className="bg-white p-3.5 md:p-5">
          <GuidesPager guides={guides} />
        </div>
      </div>
    </section>
  );
}
