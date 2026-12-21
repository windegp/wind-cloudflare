"use client";

// شارة العدد اللي بتقعد على أيقونة (السلة والإشعارات).
// المقاس والحدّ والخط والموضع كلهم هنا في مكان واحد، فالشارتين بيطلعوا
// متطابقين تمامًا وبيتحركوا مع بعض لو الشكل اتعدّل بعدين.
// الشارة بتترسم قبل هالة الأيقونة وقبل الأيقونة نفسها (شوف IconHalo)،
// فجزء منها بيستخبى ورا رسمة الأيقونة والحد الأبيض بيقطعها بشكل نضيف،
// والرقم نفسه بيفضل ظاهر بالكامل بره رسمة الأيقونة.
//
// الموضع مربوط من الشمال (مش من اليمين) عشان الجزء المستخبي ورا الأيقونة
// يفضل ثابت لو الرقم بقى خانتين: الشارة بتكبر لبرّه بعيد عن الأيقونة،
// فمفيش رقم بيتغطى لما العدد يزيد.
export const BADGE_POSITION = "-top-[1px] left-[19px]";

export default function IconBadge({ count, tone = "dark", ...rest }) {
  return (
    <span
      {...rest}
      className={`pointer-events-none absolute z-0 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-white px-[3px] text-[9px] font-black leading-none tabular-nums text-white ${BADGE_POSITION} ${tone === "alert" ? "bg-[#E11D2E]" : "bg-[#1A1A1A]"}`}
    >
      {count}
    </span>
  );
}
