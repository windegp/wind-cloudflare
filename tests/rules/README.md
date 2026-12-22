# اختبار قواعد Firestore

المحاكي يقارن ملف القواعد الجديد (`/firestore.rules`) بالنص المنشور
(`tests/rules/deployed-baseline.rules`) على نفس الحالات، ويُظهر كل صف تغيّر.

## التشغيل

```bash
npm i --no-save @firebase/rules-unit-testing firebase firebase-tools
npx firebase emulators:exec --only firestore --project demo-wind-rules \
  'node tests/rules/emulator-check.mjs'
```

يتطلب Java 11+ (لتشغيل محاكي Firestore). المنفذ 8097 من `firebase.json`.

## ما يثبته

- ٧٣ حالة موزّعة على مجهول، والمالك، ومستخدم مصادَق آخر.
- كل سلوك في النص المنشور باقٍ كما هو: قراءة `Orders`/`Customers` للمالك فقط،
  وكتابتهما بلا مصادقة، وقراءة `products`/`Reviews`/`collections` العامة،
  وإنشاء `Reviews`، وكتابة `ProductStats`، وقواعد `promoCodes` و`adminTokens`
  و`admins` و`visitor_events` و`settings`.
- المجموعات السبع الخاصة ممنوعة على المجهول **وعلى المالك**.
- أي صف تغيّر خارج السبع = فشل الاختبار (رمز خروج 1).

## الخطّ الأساس

`deployed-baseline.rules` نسخة مرجعية من النص المنشور في `wind-reviews`
(آخر إصدار Dec 20, 2026 9:14 pm) كما وصل، مع إعادة `OWNER_UID` المحجوب من
`src/lib/constants.js:9`. للاختبار فقط، ولا تُنشر.
