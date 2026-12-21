"use client";

// أيقونة بحد أبيض (halo) حوالين رسمتها.
// بنستخدمها لما الشارة بتقعد في طبقة تحت الأيقونة: الحد الأبيض بيقطع الشارة
// بشكل نضيف، فالأيقونة تفضل كاملة والرقم يفضل واضح في الجزء البارز.
export default function IconHalo({ icon: Icon, size = 24, strokeWidth = 1.5, className = "" }) {
  return (
    <span className={`relative z-10 inline-flex ${className}`.trim()}>
      <Icon size={size} strokeWidth={5} className="absolute inset-0 text-white" aria-hidden="true" />
      <Icon size={size} strokeWidth={strokeWidth} className="relative" />
    </span>
  );
}
