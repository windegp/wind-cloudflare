import Link from "next/link";
import { parseCollectionContent } from "@/lib/collectionContent";

// عرض نص الدليل بنفس محرك markdown-lite الآمن المستخدم في محتوى
// المجموعات: عناوين ## و### وقوائم وروابط داخلية فقط.
// التصميم مكمل لكروت القسم: حواف حادة، عناوين بخط جانبي غامق،
// القوائم في صناديق رمادية فاتحة، والأسئلة الشائعة بفواصل رفيعة.
export default function GuideBody({ body }) {
  const renderSegments = (segments) =>
    segments.map((segment, i) =>
      segment.type === "link" ? (
        <Link
          key={i}
          href={segment.href}
          className="text-[#1A1A1A] font-bold underline underline-offset-4 decoration-[#1A1A1A]/30 hover:decoration-[#1A1A1A]"
        >
          {segment.text}
        </Link>
      ) : (
        <span key={i}>{segment.text}</span>
      ),
    );

  let inFaq = false;

  return (
    <div className="text-[#444444] text-base md:text-[17px] leading-[1.95] font-tajawal">
      {parseCollectionContent(body).map((block, index) => {
        if (block.type === "heading") {
          const text = block.segments.map((s) => s.text).join("");
          if (block.level === 2) inFaq = text.includes("الأسئلة الشائعة");
          if (inFaq && block.level === 3) {
            return (
              <h3
                key={index}
                className="text-[#1A1A1A] text-base md:text-lg font-bold font-cairo mt-0 pt-5 border-t border-[#EAEAEA]"
              >
                {renderSegments(block.segments)}
              </h3>
            );
          }
          return block.level === 2 ? (
            <h2
              key={index}
              className="text-[#1A1A1A] text-xl md:text-2xl font-bold font-cairo mt-11 mb-3 first:mt-0 border-r-[3px] border-[#1A1A1A] pr-3 leading-snug"
            >
              {renderSegments(block.segments)}
            </h2>
          ) : (
            <h3
              key={index}
              className="text-[#1A1A1A] text-lg md:text-xl font-bold font-cairo mt-8 mb-2 border-r-[3px] border-[#1A1A1A]/25 pr-3 leading-snug"
            >
              {renderSegments(block.segments)}
            </h3>
          );
        }
        if (block.type === "list") {
          return (
            <div key={index} className="bg-[#F5F5F5] border-r-[3px] border-[#1A1A1A] px-5 py-4 my-5">
              <ul className="list-disc pr-5 space-y-1.5">
                {block.items.map((item, i) => (
                  <li key={i}>{renderSegments(item)}</li>
                ))}
              </ul>
            </div>
          );
        }
        return (
          <p key={index} className={inFaq ? "mt-1.5 mb-5" : "my-3.5"}>
            {renderSegments(block.segments)}
          </p>
        );
      })}
    </div>
  );
}
