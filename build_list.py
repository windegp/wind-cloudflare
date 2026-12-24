# -*- coding: utf-8 -*-
import json
hits = json.load(open('/tmp/wc/ar_hits.json'))
NEW = {
 ("src/components/OrderNotifications.js",140): "تنبيهات الطلبات مفعّلة على هذا الجهاز",
 ("src/components/admin/TestModeToggle.js",150): "الطلبات التي تُنشأ بهذه الهوية خلال النافذة تُعلَّم «تجربة» وتتخطى Meta وTikTok وGA والعدادات.",
 ("src/app/not-found.js",12): "الصفحة التي تبحث عنها غير موجودة",
 ("src/app/track-order/TrackOrderForm.js",114): "تم إلغاء هذا الطلب.",
 ("src/app/track-order/TrackOrderForm.js",116): "تم إرجاع هذا الطلب.",
 ("src/app/api/track-order/route.js",26): "لا يوجد طلب مطابق لهذه البيانات. يُرجى مراجعة رقم الطلب ورقم الهاتف.",
 ("src/app/api/admin/orders/[id]/bosta-unlink/route.js",49): "تم تسليم الشحنة — فك الارتباط غير مسموح لحالة نهائية.",
 ("src/app/api/admin/orders/[id]/bosta-unlink/route.js",50): "تم إرجاع الشحنة — فك الارتباط غير مسموح لحالة نهائية.",
 ("src/app/api/admin/orders/[id]/bosta-unlink/route.js",51): "الشحنة مسجلة مفقودة لدى بوسطة — فك الارتباط غير مسموح، ويلزم قرار منك على الطلب.",
 ("src/app/api/admin/orders/[id]/bosta-unlink/route.js",52): "الشحنة مسجلة تالفة لدى بوسطة — فك الارتباط غير مسموح، ويلزم قرار منك على الطلب.",
 ("src/app/thank-you/page.js",195): "الطلب محفوظ وحالة الدفع لا تزال قيد التحقق. إذا تم خصم المبلغ فلا تكرر الدفع. تواصل معنا برقم الطلب.",
 ("src/app/thank-you/page.js",237): "الطلب محفوظ وحالة الدفع لا تزال قيد التحقق. إذا تم خصم المبلغ فلا تكرر الدفع. تواصل معنا برقم الطلب.",
 ("src/app/admin/settings/shipping/page.js",113): "اترك حقل المحافظة فارغًا لاستخدام السعر العام تلقائيًا. وأي محافظة لها سعر مخصص سيُستخدم بدلًا من السعر العام (وليس بالإضافة إليه).",
 ("src/app/admin/promotions/page.js",808): "يظهر هذا النص عند تفعيل خصم المشتركين (وإذا تُركت الخانة فارغة يعود النص الافتراضي). وعند إيقاف الخصم يعرض الفوتر تلقائيًا «اشترك ليصلك أحدث العروض». تأكد من مطابقة النص للخصم الفعلي.",
 ("src/app/admin/notifications/page.js",433): "سيظهر عنوان الإشعار هنا",
 ("src/app/admin/notifications/page.js",434): "سيظهر نص الإشعار هنا، كما سيقرأه العميل في الجرس.",
 ("src/app/admin/notifications/page.js",529): "يظهر في الواجهة بزر «انسخ الكود»",
 ("src/app/admin/notifications/page.js",242): "هذه هي الإشعارات التي تظهر في جرس الموقع. والمنتهي والموقوف يختفي تلقائيًا.",
 ("src/app/admin/notifications/page.js",310): "لا توجد إشعارات.",
 ("src/app/admin/notifications/page.js",641): "هذا هو نفس الكارت الذي سيراه العميل في الجرس، بنفس المكوّن.",
 ("src/app/admin/guides/page.js",112): "هذا الرابط مستخدم لموضوع آخر في القائمة. غيّر الرابط أو افتح الموضوع الموجود.",
 ("src/app/admin/products/create/page.js",1391): "ستظهر المنتجات المختارة هنا في ويدجت البنج أسفل زر «أضف للسلة».",
 ("src/app/admin/orders/[id]/page.js",305): "هذا الطلب يحتوي على Bundle — لا يقبل التعديل.",
 ("src/app/admin/orders/[id]/page.js",509): "تم فتح واتساب، لكن تعذّر تسجيل وقت الإرسال في الطلب.",
 ("src/app/admin/orders/[id]/page.js",528): "تم فتح واتساب، لكن تعذّر تسجيل وقت الإرسال في الطلب.",
 ("src/app/admin/orders/[id]/BostaSendPanel.js",30): "تم تسليم الشحنة — فك الارتباط غير مسموح لحالة نهائية.",
 ("src/app/admin/orders/[id]/BostaSendPanel.js",31): "تم إرجاع الشحنة — فك الارتباط غير مسموح لحالة نهائية.",
 ("src/app/admin/orders/[id]/BostaSendPanel.js",32): "الشحنة مفقودة — فك الارتباط غير مسموح.",
 ("src/app/admin/orders/[id]/BostaSendPanel.js",33): "الشحنة تالفة — فك الارتباط غير مسموح.",
 ("src/app/admin/orders/[id]/BostaSendPanel.js",41): "لا توجد شحنة مرتبطة بهذا الطلب أصلًا.",
 ("src/app/admin/orders/[id]/BostaSendPanel.js",42): "هناك محاولة إرسال جارية الآن — انتظر دقيقة ثم أعد المحاولة.",
 ("src/app/admin/orders/[id]/BostaSendPanel.js",50): "تم إرسال هذا الطلب إلى شركة شحن من قبل.",
 ("src/app/admin/orders/[id]/BostaSendPanel.js",52): "رقم هاتف العميل غير صحيح — راجعه قبل الإرسال.",
 ("src/app/admin/orders/[id]/BostaSendPanel.js",54): "اسم العميل غير مسجل في الطلب.",
 ("src/app/admin/orders/[id]/BostaSendPanel.js",57): "مفتاح بوسطة غير مضبوط في السيرفر — تواصل مع المالك.",
 ("src/app/admin/orders/[id]/BostaSendPanel.js",59): "المدينة غير معروفة لدى بوسطة.",
 ("src/app/admin/orders/[id]/BostaSendPanel.js",60): "المنطقة غير معروفة لدى بوسطة.",
 ("src/app/admin/orders/[id]/BostaSendPanel.js",61): "الحي غير معروف لدى بوسطة.",
 ("src/app/admin/orders/[id]/BostaSendPanel.js",63): "لا يوجد موقع استلام مضبوط في حساب بوسطة.",
 ("src/app/admin/orders/[id]/BostaSendPanel.js",66): "رد بوسطة غير مفهوم — تحقق من الشحنة في لوحة بوسطة قبل إعادة المحاولة.",
 ("src/app/admin/orders/[id]/BostaSendPanel.js",70): "يُسجَّل هذا الطلب لدى بوسطة الآن من مكان آخر — انتظر قليلًا ثم أعد المحاولة.",
 ("src/app/admin/orders/[id]/BostaSendPanel.js",130): "تم إرسال هذا الطلب إلى شركة شحن من قبل.",
 ("src/app/admin/orders/[id]/BostaSendPanel.js",158): "لا توجد مناطق لهذه المدينة لدى بوسطة.",
 ("src/app/admin/orders/[id]/BostaSendPanel.js",435): "استخدمه إذا أُنشئت الشحنة في بوسطة لكن الطلب لم يسجّل الرقم — لتجنب إنشاء شحنة أخرى.",
 ("src/app/admin/orders/[id]/BostaSendPanel.js",480): "استخدمها إذا أُلغيت الشحنة أو مُسحت من جهة بوسطة. سيُزال رقم التتبع والحالة من الطلب، ويعود الإرسال متاحًا بمرجع جديد (R2، R3 …) حتى لا ترفضه بوسطة كمرجع مكرر.",
 ("src/app/admin/orders/[id]/BostaSendPanel.js",500): "إلغاء الشحنة في بوسطة أيضًا (إن كانت لا تزال موجودة)",
 ("src/app/admin/orders/[id]/BostaSendPanel.js",538): "بوسطة غير متاحة الآن — القائمة من آخر نسخة محفوظة وقد تكون قديمة نسبيًا.",
 ("src/app/admin/orders/[id]/BostaSendPanel.js",581): "لا توجد نتائج للبحث",
 ("src/app/admin/orders/[id]/OrderEditPanel.js",48): "هذا الطلب ليس في حالة تسمح بالتعديل (يجب ألا يكون قد تم تجهيزه).",
 ("src/app/admin/orders/[id]/OrderEditPanel.js",49): "الطلبات المستوردة من Shopify لا تُعدَّل في البداية.",
 ("src/app/admin/orders/[id]/OrderEditPanel.js",50): "تم إرسال هذا الطلب إلى شركة الشحن — التعديل مغلق.",
 ("src/app/admin/orders/[id]/OrderEditPanel.js",51): "هذا الطلب يحتوي على Bundle — لا يقبل التعديل.",
 ("src/app/admin/orders/[id]/OrderEditPanel.js",54): "التجاوز اليدوي للإجمالي للمالك والأدمن فقط.",
 ("src/app/admin/orders/[id]/OrderEditPanel.js",57): "التجاوز اليدوي خصم فقط — وليس زيادة.",
 ("src/app/admin/orders/[id]/OrderEditPanel.js",60): "أحد المنتجات غير موجود. حدّث الصفحة وأعد المحاولة.",
 ("src/app/admin/orders/[id]/OrderEditPanel.js",61): "اللون أو المقاس المختار غير موجود لهذا المنتج.",
 ("src/app/admin/orders/[id]/OrderEditPanel.js",65): "الطلب غير موجود.",
 ("src/app/admin/orders/[id]/OrderEditPanel.js",77): "الطلب «جاهز للشحن»: تُعدَّل بيانات العميل فقط — ولا تتغير السطور والأسعار بعد التجهيز.",
 ("src/app/admin/orders/[id]/OrderEditPanel.js",78): "لا يوجد أي تغيير في بيانات العميل.",
 ("src/app/admin/orders/[id]/OrderEditPanel.js",82): "الشحنة غير موجودة لدى بوسطة — راجع رقم التتبع أو أعد إنشاء الشحنة.",
 ("src/app/admin/orders/[id]/OrderEditPanel.js",589): "يُحسب الطلب من جديد كأنه طلب جديد: العروض وأسعار المنتجات وإعدادات الشحن السارية الآن (وقت التعديل) — وليس وقت الطلب الأصلي. راجع شاشة المراجعة قبل الحفظ.",
 ("src/app/admin/orders/[id]/OrderEditPanel.js",815): "هدايا العرض الحالية (حسب العروض السارية الآن) — اختر اللون:",
 ("src/app/admin/orders/[id]/OrderEditPanel.js",961): "في الطلب الأصلي — طبّقه فقط إذا كان لا يزال مستحقًا.",
 ("src/app/admin/orders/new/ManualOrderForm.js",94): "الإيميل (إجباري — عليه يُرسل تأكيد الطلب)",
 ("src/app/admin/orders/new/ManualOrderForm.js",77): "للعملاء الذين يطلبون من الرسائل. يُحسب الطلب على السيرفر بنفس عروض وخصومات الموقع.",
 ("src/app/admin/orders/new/ManualOrderForm.js",188): "لا توجد منتجات بعد. اضغط «ضيف منتج» واختر اللون والمقاس.",
 ("src/app/admin/orders/new/ManualOrderForm.js",265): "يُعلَّم «تجربة» في قائمة الطلبات، ويتخطى Meta Purchase وعدّاد العميل. وتصل الإيميلات كالمعتاد.",
 ("src/app/admin/orders/new/ManualOrderForm.js",280): "يُحسب الشحن والعروض وخصم أول طلب وكود الخصم على السيرفر وقت الإنشاء، ويظهر الإجمالي النهائي بعد الحفظ.",
 ("src/lib/abandonedCartMessage.js",83): "إذا احتجت أي مساعدة في المقاس أو الطلب أو واجهت أي مشكلة تقنية، يمكنك الرد هنا ويسعدنا مساعدتك.",
 ("src/lib/contactForm.js",75): "النوع: اشتراك خصم (وليس استفسارًا).",
 ("src/lib/guidesErrors.js",18): "رابط الموضوع غير صالح: حروف إنجليزية صغيرة وأرقام وشُرَط فقط، بدون مسافات.",
 ("src/lib/manualOrder.js",57): "إيميل العميل مطلوب وصحيح — عليه يُرسل تأكيد الطلب.",
 ("src/lib/manualOrder.js",104): "الطلبات اليدوية تُنشأ COD أو InstaPay فقط.",
 ("src/lib/manualOrderFeedback.js",34): "لم يُرسل حدث Meta Purchase: FB_CONVERSIONS_TOKEN غير مضبوط في السيرفر.",
 ("src/lib/manualOrderFeedback.js",45): "لم يُرسل حدث Meta Purchase (رفضت ميتا الحدث أو أنه غير متاح). والطلب نفسه سليم.",
 ("src/lib/manualOrderFeedback.js",66): "تم إنشاء الطلب — عدّل البيانات لإنشاء طلب جديد",
 ("src/lib/promotionsSettingsSave.js",164): "(غير موجود)",
 ("src/lib/whatsappConfirmation.js",143): "برجاء تأكيد الطلب حتى نتمكن من تجهيزه.",
}
CUSTOMER = {"src/app/not-found.js","src/app/track-order/TrackOrderForm.js","src/app/api/track-order/route.js","src/app/thank-you/page.js","src/lib/abandonedCartMessage.js","src/lib/whatsappConfirmation.js","src/lib/contactForm.js","src/lib/guidesErrors.js","src/lib/promotionsSettingsSave.js"}
rows=[]; missing=[]
for h in hits:
    k=(h['file'],h['line'])
    if k in NEW:
        cur=' '.join(h['text'].split())
        rows.append((k[0],k[1],cur,NEW[k], k[0] in CUSTOMER))
    elif k not in [("src/app/api/create-order/route.js",219),("src/app/api/fb-catalog/route.js",49),("src/app/admin/settings/members/page.js",18),("src/app/admin/settings/members/page.js",494),("src/app/admin/offers/page.js",622),("src/app/admin/offers/page.js",624),("src/app/admin/customers/page.js",667),("src/app/admin/collections/page.js",342),("src/app/admin/products/import/page.jsx",222),("src/app/admin/whatsapp/page.js",693),("src/lib/guides.js",38)]:
        missing.append(k)
cust=[r for r in rows if r[4]]; adm=[r for r in rows if not r[4]]
print("mapped=%d customer=%d admin=%d missing=%d"%(len(rows),len(cust),len(adm),len(missing)))
print("missing:", missing)
def fmt(r):
    return "%s:%d\n   الآن: «%s»\n   المقترح: «%s»" % (r[0],r[1],r[2],r[3])
open('/tmp/list_cust.txt','w',encoding='utf-8').write('\n'.join(fmt(r) for r in cust))
open('/tmp/list_adm1.txt','w',encoding='utf-8').write('\n'.join(fmt(r) for r in adm[:28]))
open('/tmp/list_adm2.txt','w',encoding='utf-8').write('\n'.join(fmt(r) for r in adm[28:]))
for f in ['/tmp/list_cust.txt','/tmp/list_adm1.txt','/tmp/list_adm2.txt']:
    print(f, len(open(f,encoding='utf-8').read()), 'chars')
