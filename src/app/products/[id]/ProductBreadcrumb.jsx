import React from "react";
import Link from "next/link";

export default function ProductBreadcrumb({ category, title }) {
  return (
    <nav className="flex items-center gap-4 text-[12px] text-[#AAAAAA] flex-nowrap overflow-hidden">
      <span className="shrink-0"><Link href="/" className="hover:text-[#111111] transition-colors">الرئيسية</Link></span>
      {category && (
        <>
          <span className="text-[#DDDDDD] shrink-0">›</span>
          <span className="shrink-0"><Link href={category.href} className="hover:text-[#111111] transition-colors">{category.cleanName}</Link></span>
        </>
      )}
      <span className="text-[#DDDDDD] shrink-0">›</span>
      <span className="text-[#333333] font-medium truncate min-w-0">{title}</span>
    </nav>
  );
}
