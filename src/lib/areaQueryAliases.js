// ============================================
// 🔤 AREA QUERY ALIASES — أسماء إنجليزي تتترجم لعربي
// ============================================
//
// المتصفح أحيانًا بيعبّي حقل المدينة من عنوان محفوظ في موقع تاني، وبيكتبه
// إنجليزي: "Cairo" أو "Alexandria" أو "Smouha". فهرس بوسطة عربي، فالبحث
// بكلمة إنجليزي مش بيرجّع حاجة والقايمة بتختفي — والعميل يفتكر إن مفيش
// اقتراحات أصلًا.
//
// هنا بنترجم أشهر الأسماء قبل البحث بس (مش بنغيّر النص اللي في الحقل ولا
// اللي بيتحفظ على الطلب). لو الاسم مش في الجدول، النص بيفضل زي ما هو،
// والسيرفر بيرجّع مناطق المحافظة الحالية كبديل.

const ALIASES = new Map(
  Object.entries({
    // المحافظات
    cairo: "القاهرة",
    "new cairo": "القاهرة الجديدة",
    alexandria: "الإسكندرية",
    alex: "الإسكندرية",
    giza: "الجيزة",
    "6th of october": "٦ أكتوبر",
    "6 october": "٦ أكتوبر",
    "october city": "٦ أكتوبر",
    "sheikh zayed": "الشيخ زايد",
    "shebin el kom": "شبين الكوم",
    "beni suef": "بني سويف",
    "bani suif": "بني سويف",
    "kafr el sheikh": "كفر الشيخ",
    "kafr elsheikh": "كفر الشيخ",
    "port said": "بورسعيد",
    "port-said": "بورسعيد",
    suez: "السويس",
    ismailia: "الإسماعيلية",
    damietta: "دمياط",
    mansoura: "المنصورة",
    tanta: "طنطا",
    damanhour: "دمنهور",
    zagazig: "الزقازيق",
    banha: "بنها",
    fayoum: "الفيوم",
    minya: "المنيا",
    assiut: "أسيوط",
    sohag: "سوهاج",
    qena: "قنا",
    luxor: "الأقصر",
    aswan: "أسوان",
    hurghada: "الغردقة",
    "sharm el sheikh": "شرم الشيخ",
    "marsa matruh": "مرسى مطروح",
    matrouh: "مطروح",
    arish: "العريش",
    "north coast": "الساحل الشمالي",
    "red sea": "البحر الأحمر",
    "new valley": "الوادي الجديد",

    // أحياء ومناطق شائعة
    smouha: "سموحة",
    maadi: "المعادي",
    "nasr city": "مدينة نصر",
    heliopolis: "مصر الجديدة",
    zamalek: "الزمالك",
    mohandessin: "المهندسين",
    dokki: "الدقي",
    agouza: "العجوزة",
    downtown: "وسط البلد",
    shubra: "شبرا",
    helwan: "حلوان",
    miami: "ميامي",
    "sidi gaber": "سيدي جابر",
    montazah: "المنتزه",
    agami: "العجمي",
    "san stefano": "سان ستيفانو",
    glim: "جليم",
    "el rehab": "الرحاب",
    rehab: "الرحاب",
    "madinty": "مدينتي",
    "madinaty": "مدينتي",
    "el shorouk": "الشروق",
    shorouk: "الشروق",
    obour: "العبور",
    badr: "بدر",
    "el tagamoa": "التجمع",
    tagamoa: "التجمع",
    "rehab city": "الرحاب",
  }),
);

// بيرجّع true لو النص كله حروف لاتينية (يعني جاي من تعبئة تلقائية غالبًا).
export function isLatinQuery(text) {
  const value = String(text || "");
  if (!/[a-z]/i.test(value)) return false;
  return !/[\u0600-\u06FF]/.test(value);
}

function normalizeKey(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// بيرجّع الاسم العربي لو معروف، وإلا النص زي ما هو.
export function translateAreaQuery(text) {
  const raw = String(text || "").trim();
  if (!raw || !isLatinQuery(raw)) return raw;
  const key = normalizeKey(raw);
  if (!key) return raw;
  if (ALIASES.has(key)) return ALIASES.get(key);
  const first = key.split(" ")[0];
  if (ALIASES.has(first)) return ALIASES.get(first);
  return raw;
}
