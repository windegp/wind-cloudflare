// إخفاء محتوى الصفحة الرئيسية المنتهي موسمياً أو بتاريخ انتهاء صريح.
// البانرات والأقسام بياناتها من Home Manager (Firestore) ومفيش خانة تاريخ انتهاء،
// فبانر موسمي زي الجمعة البيضاء كان بيفضل ظاهر بعد المناسبة. القاعدة:
// - لو العنصر فيه endsAt/endDate وعدّى، يختفي. ولو فيه startsAt ولسه ما بدأش، يختفي.
// - عناصر الجمعة البيضاء/السوداء (White/Black Friday) تظهر في نوفمبر بس.
const SEASONAL_FRIDAY = /الجمعة\s*(البيضاء|السوداء)|white\s*friday|black\s*friday/i;

function textOf(item) {
  if (!item || typeof item !== "object") return "";
  const d = item.data || {};
  return [item.title, item.name, item.bannerTitle, item.bannerSubTitle, item.subtitle,
    d.title, d.name, d.bannerTitle, d.bannerSubTitle, d.subtitle, d.heading]
    .filter((v) => typeof v === "string").join(" ");
}

export function isHomepageItemLive(item, now = new Date()) {
  if (!item || typeof item !== "object") return true;
  const ends = item.endsAt || item.endDate || item.data?.endsAt || item.data?.endDate;
  if (ends && new Date(ends).getTime() < now.getTime()) return false;
  const starts = item.startsAt || item.startDate || item.data?.startsAt || item.data?.startDate;
  if (starts && new Date(starts).getTime() > now.getTime()) return false;
  if (SEASONAL_FRIDAY.test(textOf(item)) && now.getMonth() !== 10) return false;
  return true;
}

export function filterExpiredHomepage(data, now = new Date()) {
  if (!data || typeof data !== "object") return data;
  const out = { ...data };
  if (Array.isArray(data.layout?.sections)) {
    out.layout = { ...data.layout, sections: data.layout.sections.filter((s) => isHomepageItemLive(s, now)) };
  }
  if (Array.isArray(data.hero?.slides)) {
    out.hero = { ...data.hero, slides: data.hero.slides.filter((s) => isHomepageItemLive(s, now)) };
  }
  return out;
}
