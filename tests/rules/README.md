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

- ٨٩ حالة موزّعة على مجهول، والمالك، ومستخدم مصادَق آخر.
- كل سلوك في النص المنشور باقٍ كما هو: قراءة `Orders`/`Customers` للمالك فقط،
  وكتابتهما بلا مصادقة، وقراءة `products`/`Reviews`/`collections` العامة،
  وإنشاء `Reviews`، وكتابة `ProductStats`، وقواعد `promoCodes` و`adminTokens`
  و`admins` و`visitor_events` و`settings`.
- المجموعات السبع الخاصة ممنوعة على المجهول **وعلى المالك**.
- مجموعتا ربط الطلبات (`WindOrderLinks`، `WindLinkAudit`) ممنوعتان على المجهول
  والمالك ومستخدم مصادَق آخر، على القراءة والقائمة والإنشاء والتعديل والحذف.
- أي صف تغيّر خارج السبع وخارج مجموعتَي الربط = فشل الاختبار (رمز خروج 1).

## نسخة الأدوات

القياس أدناه تمّ بـ`firebase-tools@14.19.1` و`@firebase/rules-unit-testing@3`
و`firebase@11` على Java 11. **نسخة أحدث من firebase-tools مع نسخة أقدم من
rules-unit-testing تُنتج نتائج خاطئة بلا خطأ ظاهر**: طبّقت deny-all على كل شيء
فأظهرت «صفر صفوف تغيّر» ورفضت `settings/siteSettings` للمجهول رغم أن القاعدة
تسمح به. إن ظهرت أرقام لا تُفسَّر، تحقّق من النسخ أولًا.

## الخطّ الأساس

`deployed-baseline.rules` نسخة مرجعية من النص المنشور في `wind-reviews`
(آخر إصدار Dec 20, 2026 9:14 pm) كما وصل، مع إعادة `OWNER_UID` المحجوب من
`src/lib/constants.js:9`. للاختبار فقط، ولا تُنشر.
