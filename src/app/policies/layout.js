// صفحات السياسات كانت ترث عنوان ووصف الصفحة الرئيسية (عناوين مكررة عند جوجل).
// هذا الـ layout يعطي صفحة فهرس السياسات عنوانها الخاص؛ وكل سياسة لها
// عنوانها من layout الخاص بها تحت [slug].
export const metadata = {
  title: "سياسات WIND Shopping | الشحن والاسترجاع والخصوصية",
  description:
    "سياسات WIND Shopping: الشحن والتوصيل لجميع المحافظات، الاستبدال والاسترجاع خلال 14 يوم، الشروط والأحكام، وسياسة الخصوصية.",
  alternates: { canonical: "https://windeg.com/policies" },
};

export default function PoliciesLayout({ children }) {
  return children;
}
