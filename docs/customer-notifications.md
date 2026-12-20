# إشعارات العملاء (جرس الموقع)

نظام إشعارات يظهر في جرس الهيدر: الأدمن يكتب الإشعار، والزائر يشوفه حسب
الوقت والجمهور، وحالة القراءة محفوظة على جهازه.

## الملفات

| الملف | الوظيفة |
| --- | --- |
| `src/lib/notifications.js` | كتالوج الأنواع، التحقق، الفلترة بالوقت والجمهور، الترتيب، عدّاد غير المقروء (دوال نقية) |
| `src/lib/notificationsServer.js` | قراءة الإشعارات + كاش KV 60 ثانية + التحقق من وجود أوردر للزائر |
| `src/lib/customerIdentity.js` | حفظ/قراءة رقم وإيميل العميل على جهازه بعد طلب مؤكد |
| `src/app/api/notifications/route.js` | `POST` عام: يرجّع الإشعارات النشطة حسب الجمهور |
| `src/app/api/admin/notifications/route.js` | `GET/POST/PATCH/DELETE` محمي بـ `notifications.manage` |
| `src/app/admin/notifications/page.js` | صفحة الأدمن: قائمة + إنشاء/تعديل/حذف/تفعيل + معاينة حية |
| `src/components/notifications/NotificationBell.js` | الجرس + الشارة الحمراء + البانل |
| `src/components/notifications/NotificationItem.js` | كارت الإشعار (نفس المكوّن في الواجهة والمعاينة) |

## البيانات

كولكشن `notifications`، مستند لكل إشعار:

```js
{
  type,           // offer | new_product | upcoming_product | gift | discount_code |
                  // subscription | product_reservation | news | game
  title, body,
  imageUrl,       // اختياري
  ctaLabel, ctaUrl,   // زر اختياري (الاتنين مع بعض أو مفيش)
  discountCode,   // اختياري — يظهر بزر «انسخ الكود»
  audience,       // all | never_purchased | has_order
  startsAt, endsAt,   // ISO — أقصى مدة 30 يومًا، الافتراضي 7
  pinned, active, order,
  game,           // لنوع game فقط: { prizeType, value, productId, durationDays }
  createdAt, updatedAt, createdBy
}
```

## الجمهور

- `all`: الكل.
- `never_purchased`: الزائر اللي مش معروف عنه أوردر.
- `has_order`: بعد التحقق من وجود أوردر حقيقي في `Orders` بالرقم أو الإيميل
  المحفوظ على جهاز العميل (من صفحة thank-you بعد طلب مؤكد). السلة لا تُحسب شراءً.
- أي شك أو فشل استعلام = `never_purchased` (يشوف «الكل» و«لم يشترِ» فقط).

## الحالة على الجهاز

مفيش حسابات عملاء، فحالة القراءة محفوظة في `localStorage`:

| المفتاح | المحتوى |
| --- | --- |
| `wind_notif_read_v1` | معرّفات الإشعارات المقروءة |
| `wind_notif_cleared_v1` | معرّفات اتمسحت بزر «مسح» |
| `wind_notif_cache_v1` | كاش 2 دقيقة لآخر قائمة (لتقليل الطلبات) |
| `wind_customer_v1` | رقم/إيميل العميل من آخر أوردر مؤكد |

## الكاش

`/api/notifications` يقرأ من KV بمفتاح `notifications_active_v1` لمدة 60 ثانية.
أي إنشاء/تعديل/حذف من الأدمن يمسح المفتاح فورًا، فأقصى تأخير نظري 60 ثانية.

## قواعد Firestore

القراءة والكتابة كلها من السيرفر عبر Service Account، فمش محتاجين أي
`allow` للعملاء على `notifications`. القواعد الحيّة مش في الريبو (تُدار من
الكونسول) — التوصية: تفضل الكولكشن مقفولة تمامًا على العملاء:

```javascript
    // --- Customer notifications: server-only ---
    match /notifications/{id} {
      allow read, write: if false;
    }
```

لو حبيت تفتح القراءة العامة بدل الـAPI، لازم تفتح `list` بس وتفلتر في الكود —
بس ساعتها فلترة الجمهور هتكون في المتصفح ومش موثوقة. الأفضل تسيبها مقفولة.

## الصلاحيات

- `notifications.manage`: المالك والأدمن وموظف المحتوى.
- القسم بيظهر في قائمة الأدمن حسب الصلاحية، والمسار محمي في `ROUTE_PERMISSIONS`
  وفي الـAPI بـ`verifyAdminPermission`.
