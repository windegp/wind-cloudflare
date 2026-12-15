import GuidesPager from "./GuidesPager";

// قسم «دليل الشراء» في الصفحة الرئيسية — آخر قسم قبل الفوتر مباشرة.
// يُرسم على السيرفر (العناوين في HTML الرئيسية)، ويستقبل بطاقات فقط
// (slug/title/excerpt/images)؛ نصوص الأدلة الكاملة لا تصل للمتصفح.
export default function GuidesSection({ guides = [], section }) {
  if (!guides.length) return null;
  const title = section?.title || "دليل الشراء";
  const subtitle = section?.subtitle ?? "مواضيع قد تساعدك";

  return (
    <section className="bg-white py-10 md:py-14" aria-label={title}>
      <div className="max-w-6xl mx-auto px-4 md:px-8">
        <div className="flex items-center justify-between gap-3 bg-[#E9E9E9] px-4 md:px-[18px] py-4 mb-4">
          <h2 className="text-[#1A1A1A] text-xl font-bold font-cairo">{title}</h2>
          {subtitle && (
            <span className="text-[#777777] text-[11px] font-tajawal">{subtitle}</span>
          )}
        </div>
        <GuidesPager guides={guides} />
      </div>
    </section>
  );
}
