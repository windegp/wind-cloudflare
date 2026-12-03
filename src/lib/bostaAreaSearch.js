// ============================================
// 🔎 CHECKOUT AREA SEARCH — اقتراحات مناطق بوسطة في الشيك آوت
// ============================================
//
// حقل المدينة في الشيك آوت نص حر (Shipping City). الملف ده بيغذّي
// قائمة اقتراحات اختيارية فوق نفس الحقل: العميل بيكتب أي حاجة ويكمّل
// عادي، أو يختار منطقة من قوائم بوسطة فيتكتب اسمها العربي في الحقل.
//
// مفيش معرّفات بتتخزن ومفيش أي تغيير في حفظ الطلب أو التسعير —
// الاقتراحات مساعدة بحث بس. اللي بيتحفظ هو نفس النص الحر اللي كان
// بيتحفظ قبل كده.
//
// التطبيع هنا بنفس منطق src/lib/bostaZones.js (normalizeAreaName) عشان
// الاسم اللي العميل يختاره يطابق اللي السيرفر بيدوّر عليه عند الإرسال.

// مدن بوسطة للمحافظات الـ27 اللي في الشيك آوت. الساحل الشمالي مدينة
// عند بوسطة ومالهاش محافظة مقابلة، فمش هنا. المصدر الأصلي للخريطة دي
// هو BOSTA_CITIES_BY_PROVINCE في src/lib/bostaZones.js، وفيه تيست
// بيتأكد إن الاتنين متطابقين.
export const GOVERNORATE_BOSTA_CITY_IDS = {
  "القاهرة": "FceDyHXwpSYYF9zGW",
  "الجيزة": "0064Qb0OgcA",
  "الإسكندرية": "Jrb6X6ucjiYgMP4T7",
  "الدقهلية": "RrDhS8YYsXAwZ9Zfo",
  "القليوبية": "yp3atroeTwnyiBNKE",
  "الشرقية": "6ExcoGbpYHnggP8JD",
  "المنوفية": "ruBSjGBDX9wpRa3cc",
  "الغربية": "K3RwC677J8kJytdZD",
  "البحيرة": "g3GchTSmCgR2JynsJ",
  "دمياط": "qoZvYcZ8Cqji4pGp5",
  "بورسعيد": "skFtf6ZmKo8kBEBDK",
  "السويس": "PickurJ5uJZ9rDTHW",
  "الإسماعيلية": "PJqNriLtFtx2cfkKP",
  "كفر الشيخ": "ByP7rFCjL6XzF6j4S",
  "الفيوم": "BW5MiNxEirB7tuz2y",
  "بني سويف": "LzbbvTzZ7D2CgE2PL",
  "المنيا": "si6eLnKjXqTFTMBj9",
  "أسيوط": "7mDPAohM3ArSZmWTm",
  "سوهاج": "n3EENg2adhuR9xBZK",
  "قنا": "vfTHTes3uGjAszgtg",
  "الأقصر": "wgYEdH2WMzxGE2Ztp",
  "أسوان": "kLvZ5JY6LJPL5chzN",
  "البحر الأحمر": "r5TscLCNSjR2GimxQ",
  "الوادي الجديد": "w4yDVHVJWqa4HpbzA",
  "مطروح": "KBpGiRZJMIx",
  "شمال سيناء": "ZuCaDAVQlPT",
  "جنوب سيناء": "nG_c44vHQht",
};

// أقصى عدد اقتراحات بيترندر مرة واحدة. البحث بيصفّي من قايمة المدينة
// كاملة (ممكن توصل 592 حي في القاهرة)، فبنعرض أول 120 مطابق وبعدها
// العميل بيكمّل كتابة بدل ما الصفحة تترندر كلها.
export const AREA_SUGGESTION_LIMIT = 120;

// توحيد النص العربي للمقارنة: أرقام عربية -> إنجليزية، إزالة التشكيل
// والتطويل، توحيد أشكال الألف، ة -> ه، ى -> ي، فراغات مضغوطة، وحروف
// إنجليزية صغيرة.
export function normalizeAreaQuery(text) {
  return String(text || "")
    .replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d))
    .replace(/[ً-ْٰـ]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function nameVariants(text) {
  const normalized = normalizeAreaQuery(text);
  if (!normalized) return [];
  const variants = [normalized];
  if (normalized.startsWith("ال")) variants.push(normalized.slice(2));
  else variants.push(`ال${normalized}`);
  return variants;
}

const CITY_ID_BY_GOVERNORATE = (() => {
  const index = new Map();
  for (const [name, cityId] of Object.entries(GOVERNORATE_BOSTA_CITY_IDS)) {
    for (const variant of nameVariants(name)) {
      if (!index.has(variant)) index.set(variant, cityId);
    }
  }
  return index;
})();

// معرّف مدينة بوسطة للمحافظة المختارة في الشيك آوت، أو null لو
// المحافظة مش معروفة (ساعتها الحقل بيفضل نص حر عادي).
export function governorateCityId(governorate) {
  for (const variant of nameVariants(governorate)) {
    const cityId = CITY_ID_BY_GOVERNORATE.get(variant);
    if (cityId) return cityId;
  }
  return null;
}

// بحث في اقتراحات المناطق: كل كلمة في الاستعلام لازم تظهر في اسم
// المنطقة أو الحي (عربي/إنجليزي). استعلام فاضي بيرجّع أول limit عنصر.
// بيرجّع { items, total, truncated } — items فاضية معناها مفيش مطابقة،
// وساعتها الواجهة بتخفي القائمة من غير أي رسالة "مش موجودة".
export function searchAreas(areas, query, { limit = AREA_SUGGESTION_LIMIT } = {}) {
  const list = Array.isArray(areas) ? areas : [];
  const tokens = normalizeAreaQuery(query).split(" ").filter(Boolean);
  const matched = tokens.length === 0
    ? list
    : list.filter((area) => {
        const haystack = normalizeAreaQuery(`${area?.name || ""} ${area?.zone || ""}`);
        return tokens.every((token) => haystack.includes(token));
      });
  const max = Number(limit) > 0 ? Math.floor(Number(limit)) : AREA_SUGGESTION_LIMIT;
  return {
    items: matched.slice(0, max),
    total: matched.length,
    truncated: matched.length > max,
  };
}
