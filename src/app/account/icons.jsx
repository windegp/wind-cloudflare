import React from "react";

// أيقونات صفحة الحساب: مسارات SVG فقط، بلا نصوص ولا منطق.
// تُستخدم في مكوّنات السيرفر والعميل معًا، فما فيهاش حالة ولا hooks.

const PATHS = {
  back: "M19 12H5M11 6l-6 6 6 6",
  clock: "M12 7v5l3 2M12 21a9 9 0 100-18 9 9 0 000 18z",
  cal: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4",
  cash: "M3 7h18v10H3zM12 14a2 2 0 100-4 2 2 0 000 4z",
  truck: "M3 6h11v10H3zM14 10h4l3 3v3h-7M7 19a2 2 0 100-4 2 2 0 000 4zM17 19a2 2 0 100-4 2 2 0 000 4z",
  check: "M5 12l5 5 9-10",
  redo: "M4 12a8 8 0 108-8H5M8 1L5 4l3 3",
  bag: "M5 8h14l-1 12H6zM9 8V6a3 3 0 016 0v2",
  pen: "M4 20l4-1L19 8l-3-3L5 16z",
  mail: "M3 5h18v14H3zM3 7l9 6 9-6",
  phone: "M5 4h4l2 5-3 2a11 11 0 005 5l2-3 5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2z",
  pin: "M12 21s-7-6-7-12a7 7 0 0114 0c0 6-7 12-7 12zM12 11a2 2 0 100-4 2 2 0 000 4z",
  img: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M9 10a1 1 0 100-2 1 1 0 000 2z",
  list: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01",
  user: "M12 12a4 4 0 100-8 4 4 0 000 8zM4 21a8 8 0 0116 0",
  x: "M6 6l12 12M18 6L6 18",
  trash: "M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13",
};

export const ICON_NAMES = Object.keys(PATHS);

export default function Icon({ name, className = "h-[18px] w-[18px]" }) {
  const path = PATHS[name] || PATHS.check;
  return (
    <svg
      className={`${className} shrink-0`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={path} />
    </svg>
  );
}
