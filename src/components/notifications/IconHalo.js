"use client";

// أيقونة بحد أبيض (halo) حوالين رسمتها، وبتقبل شارة عدد تترسم تحتها.
// ترتيب الطبقات: الشارة (تحت) ثم الحد الأبيض ثم الأيقونة (فوق). الحد
// الأبيض بيقطع الشارة عند حدود رسمة الأيقونة، فالرقم يفضل واضح بره.
export default function IconHalo({ icon: Icon, size = 24, strokeWidth = 1.5, className = "", badge = null }) {
  return (
    <span className={`relative z-10 inline-flex ${className}`.trim()}>
      {badge}
      <Icon size={size} strokeWidth={5} className="absolute inset-0 text-white" aria-hidden="true" />
      <Icon size={size} strokeWidth={strokeWidth} className="relative" />
    </span>
  );
}
