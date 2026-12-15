import Link from "next/link";
import { parseCollectionContent } from "@/lib/collectionContent";

// عرض نص الدليل بنفس محرك markdown-lite الآمن المستخدم في محتوى
// المجموعات: عناوين ## و### وقوائم وروابط داخلية فقط.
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

  return (
    <div className="text-[#444] text-base md:text-lg leading-loose font-tajawal">
      {parseCollectionContent(body).map((block, index) => {
        if (block.type === "heading") {
          return block.level === 2 ? (
            <h2 key={index} className="text-[#1A1A1A] text-xl md:text-2xl font-bold font-cairo mt-10 mb-3 first:mt-0">
              {renderSegments(block.segments)}
            </h2>
          ) : (
            <h3 key={index} className="text-[#1A1A1A] text-lg md:text-xl font-bold font-cairo mt-8 mb-2">
              {renderSegments(block.segments)}
            </h3>
          );
        }
        if (block.type === "list") {
          return (
            <ul key={index} className="list-disc pr-5 space-y-1.5 my-3">
              {block.items.map((item, i) => (
                <li key={i}>{renderSegments(item)}</li>
              ))}
            </ul>
          );
        }
        return (
          <p key={index} className="my-3">
            {renderSegments(block.segments)}
          </p>
        );
      })}
    </div>
  );
}
