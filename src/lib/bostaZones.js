// ============================================
// 🗺️ BOSTA ZONE MAPPING — محافظة/منطقة WIND -> مدينة/منطقة/حي بوسطة
// ============================================
//
// بوسطة لا تقبل عنوانًا إلا بمعرّفاتها هي (city / zone / district).
// عناوين WIND نص حر، فهذا الملف يحلّها على ثلاث مستويات:
//   1. المحافظة (Shipping Province) -> مدينة بوسطة: خريطة كاملة 1:1
//      لكل محافظات مصر الـ 27 (مأخوذة من قائمة مدن بوسطة الحيّة).
//   2. اسم المنطقة (حقل Shipping City) -> حي بوسطة: بذرة مبنية من
//      مطابقة عربية دقيقة وحيدة المعنى ضد قوائم بوسطة الحيّة
//      (القاهرة 592 صفًا، الجيزة 331، الإسكندرية 221).
//   3. اسم المنطقة -> منطقة بوسطة (zone) فقط: عندما تكون المنطقة
//      أوسع من حي واحد (مثل "6 أكتوبر" أو "الرحاب")، تُرجع الـ zone
//      ويختار الموظف الحي يدويًا من المنتقي.
// الأسماء الغامضة (مثل "المنتزه" — موجودة في القاهرة والإسكندرية)
// مستبعدة عمدًا من البذرة، والأسماء غير المطابِقة ترجع مستوى
// المدينة فقط — ولا يُخمَّن أي zone أبدًا.
//
// أُنشئت البذرة من لقطات بوسطة الحيّة 2026-12-03 المحفوظة في
// ~/workspace/goals/wind-bosta-shipping-integration/hidden_files/bosta-lists/
// بسكربت /tmp/bosta-seed-gen.py (قابل لإعادة التوليد عند تغيّر قوائم بوسطة).
export const BOSTA_CITIES_BY_PROVINCE = {
  "القاهرة": { cityId: "FceDyHXwpSYYF9zGW", name: "Cairo", nameAr: "القاهره", code: "EG-01" },
  "الجيزة": { cityId: "0064Qb0OgcA", name: "Giza", nameAr: "الجيزه", code: "EG-25" },
  "الإسكندرية": { cityId: "Jrb6X6ucjiYgMP4T7", name: "Alexandria", nameAr: "الاسكندريه", code: "EG-02" },
  "الدقهلية": { cityId: "RrDhS8YYsXAwZ9Zfo", name: "Dakahlia", nameAr: "الدقهليه", code: "EG-05" },
  "القليوبية": { cityId: "yp3atroeTwnyiBNKE", name: "El Kalioubia", nameAr: "القليوبيه", code: "EG-06" },
  "الشرقية": { cityId: "6ExcoGbpYHnggP8JD", name: "Sharqia", nameAr: "الشرقيه", code: "EG-10" },
  "المنوفية": { cityId: "ruBSjGBDX9wpRa3cc", name: "Monufia", nameAr: "المنوفيه", code: "EG-09" },
  "الغربية": { cityId: "K3RwC677J8kJytdZD", name: "Gharbia", nameAr: "الغربيه", code: "EG-07" },
  "البحيرة": { cityId: "g3GchTSmCgR2JynsJ", name: "Behira", nameAr: "البحيره", code: "EG-04" },
  "دمياط": { cityId: "qoZvYcZ8Cqji4pGp5", name: "Damietta", nameAr: "دمياط", code: "EG-14" },
  "بورسعيد": { cityId: "skFtf6ZmKo8kBEBDK", name: "Port Said", nameAr: "بور سعيد", code: "EG-13" },
  "السويس": { cityId: "PickurJ5uJZ9rDTHW", name: "Suez", nameAr: "السويس", code: "EG-12" },
  "الإسماعيلية": { cityId: "PJqNriLtFtx2cfkKP", name: "Ismailia", nameAr: "الاسماعيليه", code: "EG-11" },
  "كفر الشيخ": { cityId: "ByP7rFCjL6XzF6j4S", name: "Kafr Alsheikh", nameAr: "كفر الشيخ", code: "EG-08" },
  "الفيوم": { cityId: "BW5MiNxEirB7tuz2y", name: "Fayoum", nameAr: "الفيوم", code: "EG-15" },
  "بني سويف": { cityId: "LzbbvTzZ7D2CgE2PL", name: "Bani Suif", nameAr: "بني سويف", code: "EG-16" },
  "المنيا": { cityId: "si6eLnKjXqTFTMBj9", name: "Menya", nameAr: "المنيا", code: "EG-19" },
  "أسيوط": { cityId: "7mDPAohM3ArSZmWTm", name: "Assuit", nameAr: "اسيوط", code: "EG-17" },
  "سوهاج": { cityId: "n3EENg2adhuR9xBZK", name: "Sohag", nameAr: "سوهاج", code: "EG-18" },
  "قنا": { cityId: "vfTHTes3uGjAszgtg", name: "Qena", nameAr: "قنا", code: "EG-20" },
  "الأقصر": { cityId: "wgYEdH2WMzxGE2Ztp", name: "Luxor", nameAr: "الاقصر", code: "EG-22" },
  "أسوان": { cityId: "kLvZ5JY6LJPL5chzN", name: "Aswan", nameAr: "اسوان", code: "EG-21" },
  "البحر الأحمر": { cityId: "r5TscLCNSjR2GimxQ", name: "Red Sea", nameAr: "البحر الاحمر", code: "EG-23" },
  "الوادي الجديد": { cityId: "w4yDVHVJWqa4HpbzA", name: "New Valley", nameAr: "الوادي الجديد", code: "EG-24" },
  "مطروح": { cityId: "KBpGiRZJMIx", name: "Matrouh", nameAr: "مرسي مطروح", code: "EG-28" },
  "شمال سيناء": { cityId: "ZuCaDAVQlPT", name: "North Sinai", nameAr: "شمال سيناء", code: "EG-27" },
  "جنوب سيناء": { cityId: "nG_c44vHQht", name: "South Sinai", nameAr: "جنوب سيناء", code: "EG-26" },
};

export const BOSTA_DISTRICT_SEED = {
  "15 مايو": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "qWckBs-T7", zoneName: "15 May", districtId: "Iy7-lFD0BE0", districtName: "15 May" },
  "أبو النمرس": { cityId: "0064Qb0OgcA", cityName: "Giza", zoneId: "mP10DudrNKH", zoneName: "Abu ElNumros", districtId: "hD17IxYDGsn", districtName: "Abu ElNumros" },
  "الإبراهيمية": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "7oqYcDfz8h", zoneName: "ElIbrahimeyah", districtId: "09QEb42vRfG", districtName: "ElIbrahimeyah" },
  "الأميرية": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "bibVdtGGuSV", zoneName: "ElZeytoun", districtId: "_DsYyDNqmyn", districtName: "ElAmireyah" },
  "الأنفوشي": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "KX9YPNJtMtN", zoneName: "ElGomrok", districtId: "rJ7WjzrMvU", districtName: "ElAnfoushi" },
  "البدرشين": { cityId: "0064Qb0OgcA", cityName: "Giza", zoneId: "QbfAMtZGfi9", zoneName: "ElBadrashein", districtId: "0t1jRrLxIru", districtName: "ElBadrashein" },
  "البساتين": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "mQm69ArUXIz", zoneName: "ElBasatin", districtId: "SDSxn8UXU74", districtName: "ElBasatin" },
  "التجمع الأول": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "g3jl3V8FMN", zoneName: "New Cairo", districtId: "M7I3JaKpde", districtName: "1st Settlement" },
  "التجمع الثالث": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "g3jl3V8FMN", zoneName: "New Cairo", districtId: "CAG3QXcHcpl", districtName: "3rd Settlement" },
  "الحوامدية": { cityId: "0064Qb0OgcA", cityName: "Giza", zoneId: "TQxN3jnUhqV", zoneName: "ElHawamdeyah", districtId: "d6dC5UOu7Gt", districtName: "ElHawamdeyah" },
  "الخليفة": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "yFlUbkfe2K", zoneName: "ElKhalifa", districtId: "pPZsnj6hzX", districtName: "ElKhalifa" },
  "الدخيلة": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "Au7gOXdGpeV", zoneName: "ElDekhela", districtId: "2QHZaCMtxIQ", districtName: "ElDekhela" },
  "الدرب الأحمر": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "bueM10qR7o", zoneName: "ElDarb ElAhmar", districtId: "LGLyuwMf6Wz", districtName: "ElDarb ElAhmar" },
  "الدقي": { cityId: "0064Qb0OgcA", cityName: "Giza", zoneId: "RV-5b2tDKm-", zoneName: "Dokki", districtId: "ILMhxwMgTrH", districtName: "Dokki" },
  "الزاوية الحمراء": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "QKYuZQSUE68", zoneName: "ElZawya ElHamra", districtId: "Kw893Eb2owx", districtName: "ElZawya ElHamra" },
  "الزمالك": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "3wlBON0dNs", zoneName: "ElZamalek", districtId: "HWgFSqFEILN", districtName: "ElZamalek" },
  "الزيتون": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "bibVdtGGuSV", zoneName: "ElZeytoun", districtId: "G4D6OJJLmIk", districtName: "ElZeytoun" },
  "الساحل": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "kb9VJKDWo_-", zoneName: "Elsahel", districtId: "RsFomTWj3WS", districtName: "Elsahel" },
  "السرايا": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "eSzcbUZsRAH", zoneName: "Sidi Gaber", districtId: "zUpgUDy4me", districtName: "ElSaraya" },
  "السيدة زينب": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "p3eWRJodscc", zoneName: "ElSayeda Zainab", districtId: "o7sfvKDobHF", districtName: "ElSayeda Zainab" },
  "السيدة عائشة": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "sITDNfcoI_n", zoneName: "Masr ElQadimah", districtId: "tgG5820jW6qgc8UV7OD7I", districtName: "ElSayeda Aesha" },
  "الشاطبي": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "A3WshPaISv", zoneName: "Bab Sharqi", districtId: "gids8x6ojw", districtName: "ElShatby" },
  "الشرابية": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "30K7xAaRfhp", zoneName: "ElSharabiya", districtId: "6hLfHi6JoPn", districtName: "ElSharabiya" },
  "الشيخ زايد": { cityId: "0064Qb0OgcA", cityName: "Giza", zoneId: "CHZJGpbyab", zoneName: "ElSheikh Zayed", districtId: "rdvFQsb5Qdl", districtName: "ElSheikh Zayed" },
  "الصف": { cityId: "0064Qb0OgcA", cityName: "Giza", zoneId: "ULL4DLjuJ3t", zoneName: "ElSaf", districtId: "CoHS8Uklmi9", districtName: "ElSaf" },
  "الظاهر": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "M4RlEEGXBd3", zoneName: "Daher", districtId: "9wD2KKwdMkL", districtName: "ElZaher" },
  "العباسية": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "5ztjryfSSB", zoneName: "ElWaili", districtId: "-gpQCHTROU", districtName: "Abbaseya" },
  "العجمي": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "Au7gOXdGpeV", zoneName: "ElDekhela", districtId: "Nnnslr1KbM3", districtName: "ElAgamy" },
  "العجوزة": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "vBjE6rIAbUe", zoneName: "Agouza", districtId: "GGxcZSBZyaa", districtName: "Agouza" },
  "العصافرة": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "Dcz5iviLLiJ", zoneName: "ElMontazah", districtId: "qhCx6SDCK6E", districtName: "ElAsafra" },
  "العطارين": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "B-5xM8FI3xv", zoneName: "ElAttarin", districtId: "qR5IT5rOhQJ", districtName: "ElAttarin" },
  "العمرانية": { cityId: "0064Qb0OgcA", cityName: "Giza", zoneId: "8ejHpg33NSR", zoneName: "ElOmraniya", districtId: "jDKBDI_Fp93", districtName: "ElOmraniya" },
  "العياط": { cityId: "0064Qb0OgcA", cityName: "Giza", zoneId: "l7zGLJ5AA-M", zoneName: "ElAyat", districtId: "pqA7u6mlgSs", districtName: "ElAyat" },
  "الفسطاط": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "sITDNfcoI_n", zoneName: "Masr ElQadimah", districtId: "O20XhCaMZ4HR", districtName: "Fustat" },
  "القباري": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "tUD8uZW2NIm", zoneName: "Mina ElBasal", districtId: "JSXmQ9en50k", districtName: "ElQabari" },
  "القلعة": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "yFlUbkfe2K", zoneName: "ElKhalifa", districtId: "R1f70jOPe", districtName: "Citadel (ElKal3a)" },
  "اللبان": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "KoiFVjBFMFm", zoneName: "ElLabban", districtId: "qkrNVi8Fcoo", districtName: "ElLabban" },
  "الماظة": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "0uqg4ONS-T", zoneName: "Masr ElGedida", districtId: "wPhc0TkL1", districtName: "Almazah" },
  "المرج": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "Dz6DwDOdgSf", zoneName: "ElMarg", districtId: "a2DOKOilPod", districtName: "ElMarg" },
  "المطرية": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "uERXkieO3fX", zoneName: "ElMatareya", districtId: "V5nzkT9MTF_", districtName: "ElMatareya" },
  "المعادي": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "oTL8FAlzHa", zoneName: "ElMaadi", districtId: "u4U-TSA_cG", districtName: "ElMaadi" },
  "المعمورة": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "Dcz5iviLLiJ", zoneName: "ElMontazah", districtId: "GgqsbeejHQy", districtName: "ElMaamourah" },
  "المكس": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "Au7gOXdGpeV", zoneName: "ElDekhela", districtId: "8gku2c1eK52", districtName: "ElMax" },
  "المنشية": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "M2qlATZ2VB9", zoneName: "ElMansheya", districtId: "WsKLcCFRqJI", districtName: "ElMansheya" },
  "المنيب": { cityId: "0064Qb0OgcA", cityName: "Giza", zoneId: "5ElbiaPc2pN", zoneName: "ElMunib", districtId: "BWGIblE1lk", districtName: "ElMunib" },
  "المنيل": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "sITDNfcoI_n", zoneName: "Masr ElQadimah", districtId: "kLlTt19MjQW", districtName: "ElManyal" },
  "المهندسين": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "vBjE6rIAbUe", zoneName: "Agouza", districtId: "pOnxWrFk4", districtName: "Mohandesiin" },
  "الوراق": { cityId: "0064Qb0OgcA", cityName: "Giza", zoneId: "XTryFv_Dnmt", zoneName: "ElWarraq", districtId: "eY34OSAw6Fe", districtName: "ElWarraq" },
  "إمبابة": { cityId: "0064Qb0OgcA", cityName: "Giza", zoneId: "3BZ3_ez24ey", zoneName: "Imbaba", districtId: "Qi3mLg3Tq5", districtName: "Imbaba" },
  "أوسيم": { cityId: "0064Qb0OgcA", cityName: "Giza", zoneId: "CBC7jBr_osj", zoneName: "Awsim", districtId: "8PdYhQmU9ks", districtName: "Awsim" },
  "باب الشعرية": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "EYNsM7fCli", zoneName: "Bab ElSharia", districtId: "HnYVvvegzdd", districtName: "Bab ElSharia" },
  "باكوس": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "zJZWu09Vo-l", zoneName: "Qesm ElRaml", districtId: "sReYtLyvYk", districtName: "Bacos" },
  "بحري": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "KX9YPNJtMtN", zoneName: "ElGomrok", districtId: "CY6MoVTNb8", districtName: "Bahary" },
  "برج العرب": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "SFwAHJ3YCot", zoneName: "Borg ElArab", districtId: "6NDMbhgBKo", districtName: "Borg ElArab" },
  "بولاق الدكرور": { cityId: "0064Qb0OgcA", cityName: "Giza", zoneId: "amWkOXEMBzA", zoneName: "Bolak ElDakrour", districtId: "e8sqz15AADB", districtName: "Bolak ElDakrour" },
  "ترسا": { cityId: "0064Qb0OgcA", cityName: "Giza", zoneId: "6H2Y1vDnwkU", zoneName: "ElHaram", districtId: "CKkkuvfnjSq", districtName: "Tersa-Giza" },
  "جاردن سيتي": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "X8cQwam6-4", zoneName: "Qasr ElNile", districtId: "JSfFhvnU8iC", districtName: "Garden City" },
  "جليم": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "zJZWu09Vo-l", zoneName: "Qesm ElRaml", districtId: "tuZGvI0k0V0", districtName: "Gleem" },
  "جناكليس": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "zJZWu09Vo-l", zoneName: "Qesm ElRaml", districtId: "YdaQRM5FX_H", districtName: "Janaklees" },
  "حدائق أكتوبر": { cityId: "0064Qb0OgcA", cityName: "Giza", zoneId: "QoHN-zG2tF", zoneName: "6 October", districtId: "jdW_Aq5caxO", districtName: "October Gardens" },
  "حدائق الأهرام": { cityId: "0064Qb0OgcA", cityName: "Giza", zoneId: "WqyinlZjsn", zoneName: "Hadabet ElAhram", districtId: "HivsMuRTx0S", districtName: "Pyramids Gardens" },
  "حدائق حلوان": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "NQz5sDOeG", zoneName: "Helwan", districtId: "2gmJH3RCnMrS", districtName: "Hadayk Helwan" },
  "حلوان": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "NQz5sDOeG", zoneName: "Helwan", districtId: "6YrUkz3c--", districtName: "Helwan" },
  "حي السفارات": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "8wlSvImUB7P", zoneName: "Nasr City", districtId: "fsls92rzvX", districtName: "Hay ElSefarat" },
  "دار السلام": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "mQm69ArUXIz", zoneName: "ElBasatin", districtId: "Tdlazfx8NH7", districtName: "Dar ElSalam" },
  "رشدي": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "eSzcbUZsRAH", zoneName: "Sidi Gaber", districtId: "Qp1Xyx-urnt", districtName: "Roushdy" },
  "روض الفرج": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "e0--ui8WaFh", zoneName: "Rod ElFarag", districtId: "NbxR4XwWniX", districtName: "Rod ElFarag" },
  "روكسي": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "0uqg4ONS-T", zoneName: "Masr ElGedida", districtId: "TxiSG7fjhvYlreI7", districtName: "Roxy" },
  "زهراء المعادي": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "oTL8FAlzHa", zoneName: "ElMaadi", districtId: "x3aDAnwakN", districtName: "Zahraa El Maadi" },
  "ساقية مكي": { cityId: "0064Qb0OgcA", cityName: "Giza", zoneId: "WmrmdK-mh0r", zoneName: "Saqiyet Mekki", districtId: "UgWX5GYiOht", districtName: "Saqiyet Mekki" },
  "سان ستيفانو": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "zJZWu09Vo-l", zoneName: "Qesm ElRaml", districtId: "yawkzNQEjh", districtName: "San Stifano" },
  "سبورتنج": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "eSzcbUZsRAH", zoneName: "Sidi Gaber", districtId: "E5QM2xhRs8D", districtName: "Sporting" },
  "سقارة": { cityId: "0064Qb0OgcA", cityName: "Giza", zoneId: "QbfAMtZGfi9", zoneName: "ElBadrashein", districtId: "R1p1Pi02AVa", districtName: "Saqarah" },
  "سموحة": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "eSzcbUZsRAH", zoneName: "Sidi Gaber", districtId: "fABzAtl0E5", districtName: "Smouha" },
  "سيدي جابر": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "eSzcbUZsRAH", zoneName: "Sidi Gaber", districtId: "TIOHAQrPWD", districtName: "Sidi Gaber" },
  "شبرا": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "381yONrde9", zoneName: "Shoubra", districtId: "rrxkdu38DNyE", districtName: "Shoubra" },
  "طرة": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "E-QIOwyxHf2", zoneName: "Tura", districtId: "BLrkFvngycw", districtName: "Tura" },
  "عابدين": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "dQOR0q4COjC", zoneName: "Abdeen", districtId: "zDdEL5RT52B", districtName: "Abdeen" },
  "عين الصيرة": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "sITDNfcoI_n", zoneName: "Masr ElQadimah", districtId: "bT0zlM_p_T-", districtName: "Ein ElSeirah" },
  "غمرة": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "M4RlEEGXBd3", zoneName: "Daher", districtId: "Mmq3BHrLlf_", districtName: "Ghamrah" },
  "فيصل": { cityId: "0064Qb0OgcA", cityName: "Giza", zoneId: "6H2Y1vDnwkU", zoneName: "ElHaram", districtId: "6wMVjuFb4Kl", districtName: "Faisal" },
  "كامب شيزار": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "7oqYcDfz8h", zoneName: "ElIbrahimeyah", districtId: "WmMNSFnJJDQ", districtName: "Camp Shizar" },
  "كرداسة": { cityId: "0064Qb0OgcA", cityName: "Giza", zoneId: "3BZ3_ez24ey", zoneName: "Imbaba", districtId: "Z9mDrsIaDM1", districtName: "Kerdasah" },
  "كرموز": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "Vvt0BVgml8v", zoneName: "Karmouz", districtId: "WRaKO9GeL3s", districtName: "Karmouz" },
  "كفر عبده": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "zJZWu09Vo-l", zoneName: "Qesm ElRaml", districtId: "NXznV13b1_Q", districtName: "Kafr Abdo" },
  "كليوباترا": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "eSzcbUZsRAH", zoneName: "Sidi Gaber", districtId: "vMjKJQK9Nm", districtName: "Cleopatra" },
  "كوبري القبة": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "Ko5LSuutK0", zoneName: "Hadaiq ElQobbah", districtId: "Y2es6CFsT1", districtName: "Kobry ElQobbah" },
  "لوران": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "zJZWu09Vo-l", zoneName: "Qesm ElRaml", districtId: "EcYGesEaDe4", districtName: "Loaran" },
  "محرم بك": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "ZIm2KYviCeV", zoneName: "Moharram Bek", districtId: "1nkXBVF08A", districtName: "Moharram Bek" },
  "مدينة السلام": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "F31uY_RRX52", zoneName: "ElSalam", districtId: "0ktRk51Grdf", districtName: "ElSalam City" },
  "مساكن شيراتون": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "0uqg4ONS-T", zoneName: "Masr ElGedida", districtId: "SKbKnoJ5QiOS2AWW3S6CC", districtName: "Masaken Sheraton" },
  "منشية ناصر": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "qkzq6-_B23", zoneName: "Minshat Nasir", districtId: "ees0egQue1v", districtName: "Mansheya Nasir" },
  "ميامي": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "Dcz5iviLLiJ", zoneName: "ElMontazah", districtId: "kXSt_1fiAvh", districtName: "Miami" },
  "مينا البصل": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "tUD8uZW2NIm", zoneName: "Mina ElBasal", districtId: "oTW9DR94Z1o", districtName: "Mina ElBasal" },
  "نزلة السمان": { cityId: "0064Qb0OgcA", cityName: "Giza", zoneId: "6H2Y1vDnwkU", zoneName: "ElHaram", districtId: "BIiZAo_XsS8", districtName: "Nazlet ElSemman" },
  "وسط البلد": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "dQOR0q4COjC", zoneName: "Abdeen", districtId: "KV9fhG8LRCU", districtName: "Downtown Cairo" },
};

export const BOSTA_ZONE_SEED = {
  "6 أكتوبر": { cityId: "0064Qb0OgcA", cityName: "Giza", zoneId: "QoHN-zG2tF", zoneName: "6 October" },
  "الأزبكية": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "zFdbFQkVqV", zoneName: "ElAzbakeya" },
  "الجمالية": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "ZZVz9E5VN2", zoneName: "ElGamaliya" },
  "الرحاب": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "P2YmhCpIkdr", zoneName: "ElRehab" },
  "الشروق": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "BOGhk97qy3h", zoneName: "ElShorouk" },
  "العامرية": { cityId: "Jrb6X6ucjiYgMP4T7", cityName: "Alexandria", zoneId: "AiYSIVQZtiB", zoneName: "ElAmaria" },
  "العبور": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "BOGhk97qy3hMIO", zoneName: "Obour" },
  "المقطم": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "yFlUbkfe2KmIOp2p", zoneName: "ElMokattam" },
  "النزهة": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "CEKC9eD7YgF", zoneName: "ElNozha" },
  "الهرم": { cityId: "0064Qb0OgcA", cityName: "Giza", zoneId: "6H2Y1vDnwkU", zoneName: "ElHaram" },
  "الوايلي": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "5ztjryfSSB", zoneName: "ElWaili" },
  "جسر السويس": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "Cs9gQ7b0oDnC", zoneName: "Gesr ElSuez" },
  "عين شمس": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "HHb5ktkbeBa", zoneName: "Ein Shams" },
  "مدينتي": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "P2YmhCpIkdt", zoneName: "Madinaty" },
  "مدينة بدر": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "MxWb8jXKXqj", zoneName: "Badr City" },
  "مدينة نصر": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "8wlSvImUB7P", zoneName: "Nasr City" },
  "مصر الجديدة": { cityId: "FceDyHXwpSYYF9zGW", cityName: "Cairo", zoneId: "0uqg4ONS-T", zoneName: "Masr ElGedida" },
};

// --------------------------------------------
// التطبيع والمطابقة
// --------------------------------------------

export const BOSTA_COUNTRY_ID = "60e4482c7cb7d4bc4849c4d5";

// توحيد النص العربي للمقارنة: إزالة التشكيل والتطويل، توحيد أشكال
// الألف، ة -> ه، ى -> ي، أرقام عربية -> إنجليزية، فراغات مضغوطة.
export function normalizeAreaName(text) {
  return String(text || "")
    .replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d))
    .replace(/[ً-ْٰـ]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/\s+/g, " ")
    .trim();
}

function nameVariants(text) {
  const normalized = normalizeAreaName(text);
  if (!normalized) return [];
  const variants = [normalized];
  if (normalized.startsWith("ال")) variants.push(normalized.slice(2));
  else variants.push(`ال${normalized}`);
  return variants;
}

// فهارس مطبَّعة: مفاتيح البذرة نصوص عربية طبيعية (مثل "القاهرة")،
// بينما المقارنة تتم بعد التطبيع (مثل "القاهره") — فالفهرس يبنى مرة
// واحدة من الصيغ المطبَّعة لكل مفتاح وصيغها بلا "ال" وبه.
function buildSeedIndex(seed) {
  const index = new Map();
  for (const [name, value] of Object.entries(seed)) {
    for (const variant of nameVariants(name)) {
      if (!index.has(variant)) index.set(variant, value);
    }
  }
  return index;
}

const CITY_INDEX = buildSeedIndex(BOSTA_CITIES_BY_PROVINCE);
const DISTRICT_INDEX = buildSeedIndex(BOSTA_DISTRICT_SEED);
const ZONE_INDEX = buildSeedIndex(BOSTA_ZONE_SEED);

function lookupIndexed(index, text) {
  for (const variant of nameVariants(text)) {
    if (index.has(variant)) return index.get(variant);
  }
  return null;
}

// أجزاء حقل نصي مفصولة بـ - أو ، أو , (مثل "مدينة نصر - الحي الثامن").
function splitAreaParts(text) {
  return String(text || "")
    .split(/[-،,]/)
    .map((part) => part.trim())
    .filter(Boolean);
}

export function resolveBostaCity(province) {
  return lookupIndexed(CITY_INDEX, province);
}

// يحلّ عنوان طلب WIND إلى معرّفات بوسطة.
// يرجع { cityId, cityName, zoneId, zoneName, districtId, districtName, level }
// حيث level واحد من: "district" (كامل) أو "zone" (يحتاج اختيار حي)
// أو "city" (يحتاج اختيار منطقة وحي) — أو null عندما تكون المحافظة
// نفسها غير معروفة.
// يبحث في حقل Shipping City أولًا ثم في أجزائه المفصولة.
export function resolveBostaArea({ province, city } = {}) {
  const cityInfo = resolveBostaCity(province);
  if (!cityInfo) return null;
  const base = {
    cityId: cityInfo.cityId,
    cityName: cityInfo.name,
    zoneId: null,
    zoneName: null,
    districtId: null,
    districtName: null,
    level: "city",
  };
  const candidates = [city, ...splitAreaParts(city)].filter(Boolean);
  for (const candidate of candidates) {
    const district = lookupIndexed(DISTRICT_INDEX, candidate);
    if (district && district.cityId === cityInfo.cityId) {
      return { ...base, ...district, level: "district" };
    }
  }
  for (const candidate of candidates) {
    const zone = lookupIndexed(ZONE_INDEX, candidate);
    if (zone && zone.cityId === cityInfo.cityId) {
      return { ...base, ...zone, level: "zone" };
    }
  }
  return base;
}

// كل مدن بوسطة (28): الـ27 محافظة + الساحل الشمالي (مدينة عند بوسطة
// مالهاش محافظة مقابلة). المنتقي في الأدمن بيعرضهم كلهم، والسيرفر
// بيقبل cityId من القائمة دي بس.
export const BOSTA_NORTH_COAST_CITY = {
  cityId: "2hGtNLfRgqGrJjnW9",
  name: "North Coast",
  nameAr: "الساحل الشمالي",
  code: "",
};

export const BOSTA_ALL_CITIES = [
  ...Object.values(BOSTA_CITIES_BY_PROVINCE),
  BOSTA_NORTH_COAST_CITY,
];

export function findBostaCityById(cityId) {
  const id = String(cityId || "");
  return BOSTA_ALL_CITIES.find((city) => city.cityId === id) || null;
}

function searchText(text) {
  return normalizeAreaName(text).toLowerCase();
}

// بحث في أحياء مدينة بوسطة بالعربي أو الإنجليزي. كل كلمة في الاستعلام
// لازم تظهر في اسم الحي أو المنطقة (عربي/إنجليزي) — "دق" تجيب "الدقي"،
// "new cairo" تجيب القاهرة الجديدة. استعلام فاضي يرجّع القائمة كلها.
export function filterBostaDistricts(districts, query) {
  const list = Array.isArray(districts) ? districts : [];
  const tokens = searchText(query).split(" ").filter(Boolean);
  if (!tokens.length) return list;
  return list.filter((row) => {
    const haystack = searchText(
      [row.districtName, row.districtOtherName, row.zoneName, row.zoneOtherName].join(" "),
    );
    return tokens.every((token) => haystack.includes(token));
  });
}

// ——— مناطق بوسطة المحفوظة على الطلب ———
// بعد أي إرسال ناجح (أو من الشيك أوت لاحقًا) الطلب بيحتفظ بمعرّفات
// مدينة/منطقة/حي بوسطة. الإرسال بيستخدمها مباشرة بدل تخمين النص الحر،
// واختيار الموظف اليدوي بيغلبها دايمًا.
const BOSTA_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function storedBostaArea(order) {
  const city = findBostaCityById(order?.bostaAreaCityId);
  const zoneId = String(order?.bostaAreaZoneId || "");
  const districtId = String(order?.bostaAreaDistrictId || "");
  if (!city || !BOSTA_ID_PATTERN.test(zoneId) || !BOSTA_ID_PATTERN.test(districtId)) {
    return null;
  }
  return {
    cityId: city.cityId,
    cityName: city.name,
    zoneId,
    zoneName: String(order.bostaAreaZoneName || "") || null,
    districtId,
    districtName: String(order.bostaAreaDistrictName || "") || null,
    level: "stored",
  };
}

// الحقول اللي بتتكتب على الطلب. source: "auto" | "admin" | "customer".
export function bostaAreaFields(area, source) {
  return {
    bostaAreaCityId: area.cityId,
    bostaAreaCityName: area.cityName || null,
    bostaAreaZoneId: area.zoneId,
    bostaAreaZoneName: area.zoneName || null,
    bostaAreaDistrictId: area.districtId,
    bostaAreaDistrictName: area.districtName || null,
    bostaAreaSource: source,
  };
}
