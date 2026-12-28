// ============================================
// 🗑️ حذف مستند عميل واحد — مستند `Customers` فقط
// ============================================
//
// قرار المالك (٢٨ ديسمبر ٢٠٢٦): حذف العميل يمسح **مستند العميل وحده**.
// الطلبات تفضل زي ما هي (وترجع تتربط لما يسجل من جديد)، وكذلك الإحصائيات
// والشحن (بوسطة) وربط جوجل/الرقم وحسابات الجلسات: مفيش أي كولكشن تاني
// بيتلمس هنا. الحذف موجود لأن المالك محتاج يمسح إيميله بطلباته ويرجع
// يجرب التسجيل من الأول.
//
// الفرق عن `deleteCustomers` في `adminWrites.js`: ذاك حذف عام (حتى ٥٠
// عميل) وبيرفض أي عميل عنده طلبات، وبيعمل حذف مسودات. ده حذف واحد،
// بمستند واحد، وبيرفض لو الطلب مش مسمّي العميل صح.
//
// ── هوية العميل: مصدر واحد للحقيقة ────────────────────────────────
// `identitySets` هي التعريف الوحيد لـ«نفس العميل»: مجموعة إيميلات
// (lowercase، من `Email` أو `email` أو معرّف المستند لو كان إيميل) ومجموعة
// هواتف (مفتاح آخر ١٠ أرقام، من `Phone` أو `phone` أو معرّف رقمي). نفس
// التعريف بيستخدمه المطابق (`identifierMatchesCustomer`) وفحص التكرار،
// فمستند تاني ما ينفعش «يهرب» من الفحص بشكل يقبله المطابق.
//
// ── حدود الضمان (اقرأ ده قبل أي تعديل) ────────────────────────────
// فحص التكرار **قراءة كاملة لمجموعة `Customers` ثم مقارنة في الذاكرة**،
// لأن Firestore ما بيعرفش مساواة غير حرفية (case-sensitive) على النصوص،
// فما ينفعش يُعبَّر عن «نفس الإيميل بأي حالة حروف» أو «نفس الرقم بأي
// صيغة» كاستعلام مساواة واحد. لو القراءة ناقصة (تجاوزت سقف الصفحات) أو
// فشلت، الحذف بيُرفض (fail closed) بدل ما يمشي على فحص ناقص.
// الضمان: «مفيش مستند عميل تاني بنفس الهوية وقت الفحص». فجوة ممكنة:
// مستند جديد يتكتب بين الفحص والـcommit. مستند الهدف نفسه محمي بشرط
// `updateTime` (نسخة القراءة) على عملية الحذف، فأي تعديل عليه في النافذة
// دي يُفشل الـcommit كله (409) ولا يُحذف شيء. Firestore هنا (REST بلا
// معاملات) ما بيقدمش شرطًا مسبقًا على نتيجة استعلام، فالفجوة دي مُوثَّقة
// وما بتتقدّمش كضمان مطلق.
//
// كل الدوال بتستقبل `store` (get/query/listAll/commit) فتُختبر بمخزن وهمي
// بلا شبكة — نفس نمط `adminWrites`.

import { getCairoTimestamp } from "@/lib/analytics-helpers";
import { AUDIT_COLLECTION } from "@/lib/adminWrites";

export const CUSTOMERS_COLLECTION = "Customers";

// نفس سطر `adminWrites`: معرّفات شوبيفاي بتبدأ بـ"#" فالسطر بيسمح بها.
// ممنوع أي wildcard: الحذف بالمعرّف الحرفي وحده.
const DOC_ID = /^#?[A-Za-z0-9_.@+-]{1,254}$/;
const WILDCARD = /[*%]/;
const MAX_IDENTIFIER = 254;

// سقف قراءة فحص التكرار: ٣٠٠ مستند في الصفحة (pageSize في firestoreAdminListAll)
// × ٣٠ صفحة = ٩٠٠٠ مستند. السقف مش اختياري: كل صفحة subrequest، وCloudflare
// Workers بيحدّ عددها لكل طلب (~٥٠ في الخطة المدفوعة)، فـ٣٠ صفحة + التوكن +
// الـcommit تفضل جوّه الحد. فوق السقف القراءة تبقى ناقصة والحذف يُرفض
// (`duplicate_check_incomplete`) بدل ما يمشي على فحص جزئي.
export const DUPLICATE_SCAN_MAX_PAGES = 30;

export class CustomerDeleteError extends Error {
  constructor(code, status = 400, details = null) {
    super(code);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

/** أرقام فقط (نفس تطبيع الهاتف المتبع في الحذف العام). */
export function digitsOnly(value) {
  return String(value ?? "").replace(/[^0-9]/g, "");
}

/**
 * مفتاح مقارنة الهاتف: آخر ١٠ أرقام لو الرقم ١٠ أو أكتر، وإلا الأرقام كما هي.
 * 01055351494 و+201055351494 و00201055351494 و201055351494 كلهم مفتاح واحد.
 */
export function phoneKey(value) {
  const digits = digitsOnly(value);
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

/** إيميل المستند (lowercase) أو "" — الحقلين Email وemail مستخدمين في الكود. */
export function emailOf(customer) {
  const email = String(customer?.Email || customer?.email || "").trim().toLowerCase();
  return email.includes("@") ? email : "";
}

/** هاتف المستند كما هو مخزَّن، أو "" لو مفيش. */
export function phoneOf(customer) {
  return String(customer?.Phone || customer?.phone || "").trim();
}

/**
 * هوية العميل: كل الإيميلات وكل الهواتف اللي بتشاور على نفس الشخص.
 * معرّف المستند داخل فيها كذلك، لأن الكود بيعمل مستندات مفتاحها الإيميل
 * أو الرقم (checkout/page.js وcustomerAccount.js).
 */
export function identitySets(customerId, customer) {
  const emails = new Set();
  const phones = new Set();
  const addEmail = (value) => {
    const email = String(value ?? "").trim().toLowerCase();
    if (email.includes("@")) emails.add(email);
  };
  const addPhone = (value) => {
    const key = phoneKey(value);
    if (key.length >= 8) phones.add(key);
  };
  addEmail(customer?.Email);
  addEmail(customer?.email);
  addEmail(customerId);
  addPhone(customer?.Phone);
  addPhone(customer?.phone);
  const id = String(customerId ?? "");
  if (!id.includes("@")) addPhone(id);
  return { emails, phones };
}

/** هل المستندان لنفس العميل؟ تقاطع هويتين غير فارغ. */
export function sharesIdentity(a, b) {
  for (const email of a.emails) if (b.emails.has(email)) return true;
  for (const phone of a.phones) if (b.phones.has(phone)) return true;
  return false;
}

/**
 * نوع المعرّف اللي الطلب سمّى بيه العميل:
 *   email — فيه "@"
 *   phone — أرقامه ٨ أو أكتر (أرقام أرضي/موبايل، بلا "@")
 *   id    — أي حاجة تانية (معرّف مستند حرفي)
 */
export function identifierKind(identifier) {
  const value = String(identifier ?? "").trim();
  if (!value) return "";
  if (value.includes("@")) return "email";
  if (digitsOnly(value).length >= 8) return "phone";
  return "id";
}

/**
 * هل المعرّف المذكور في الطلب بيسمّي نفس مستند العميل ده؟
 * الإيميل بيقارن lowercase، والهاتف بمفتاح آخر ١٠ أرقام، والمعرّف الحرفي
 * بيقارن بمعرّف المستند زي ما هو. أي فشل = false (الراوت بيرفض).
 */
export function identifierMatchesCustomer(customerId, customer, identifier) {
  const value = String(identifier ?? "").trim();
  if (!value) return false;
  const kind = identifierKind(value);
  if (kind === "email") return identitySets(customerId, customer).emails.has(value.toLowerCase());
  if (kind === "phone") return identitySets(customerId, customer).phones.has(phoneKey(value));
  return value === String(customerId || "");
}

/** معرّف التدقيق — نفس شكل `adminWrites` (وقت + عشوائي). */
export function newAuditId(now = Date.now()) {
  return `${now}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * حذف مستند عميل واحد.
 *
 * يرجّع { customerId, identifier, identifierType, ordersOnDocument, auditId }
 * أو يرمي CustomerDeleteError بـ:
 *   400 invalid_customer_id | identifier_required | invalid_identifier
 *   404 customer_not_found
 *   409 identifier_mismatch | ambiguous_customer_documents | duplicate_check_incomplete | customer_changed
 *   503 duplicate_check_failed (تعذّرت قراءة مجموعة العملاء)
 *
 * ما يُكتب: حذف `Customers/{id}` بشرط نسخة القراءة + صف تدقيق في
 * `WindAdminAudit`، في **commit واحد** — إما الاتنين أو لا شيء. مفيش أي
 * كتابة تانية.
 */
export async function deleteCustomerDocument({
  store,
  customerId,
  identifier,
  actor = null,
  now = Date.now(),
  auditId = null,
} = {}) {
  const id = typeof customerId === "string" ? customerId.trim() : "";
  if (!id || WILDCARD.test(id) || !DOC_ID.test(id)) {
    throw new CustomerDeleteError("invalid_customer_id", 400);
  }

  const named = typeof identifier === "string" ? identifier.trim() : "";
  if (!named) throw new CustomerDeleteError("identifier_required", 400);
  if (named.length > MAX_IDENTIFIER || WILDCARD.test(named)) {
    throw new CustomerDeleteError("invalid_identifier", 400);
  }

  const record = await store.get(CUSTOMERS_COLLECTION, id);
  if (!record) throw new CustomerDeleteError("customer_not_found", 404);
  const customer = record.data || {};

  // الطلب لازم يسمّي نفس العميل: إيميل أو تليفون مطابق للمستند.
  if (!identifierMatchesCustomer(id, customer, named)) {
    throw new CustomerDeleteError("identifier_mismatch", 409);
  }

  // معرّف بيوصل لأكتر من مستند = مش «مستند واحد»: نرفض بدل ما نحذف واحد
  // منهم ونسيب التاني. قراءة فاشلة أو ناقصة كذلك = رفض (fail closed).
  await assertSingleDocument(store, id, customer);

  const kind = identifierKind(named);
  const audit = {
    action: "customer_delete",
    customerId: id,
    identifier: named,
    identifierType: kind,
    // عدّاد المستند نفسه — الطلبات مش بتتقرأ ولا بتتلمس في الحذف ده.
    ordersOnDocument: Number(customer["Total Orders"] || 0) || 0,
    adminUid: String(actor?.uid || ""),
    adminRole: actor?.role ? String(actor.role) : null,
    at: getCairoTimestamp(),
    atMs: now,
    deletes: [id],
    keeps: ["Orders", "settings.counters", "shipping", "account links", "sessions"],
  };

  const rowId = auditId || newAuditId(now);
  // الحذف بشرط النسخة: لو المستند اتغيّر بعد القراءة، Firestore يرفض
  // الـcommit كله (409) — ولا الحذف ولا صف التدقيق بيتكتبوا.
  try {
    await store.commit([
      { collection: CUSTOMERS_COLLECTION, id, delete: true, ...(record.version ? { version: record.version } : {}) },
      { collection: AUDIT_COLLECTION, id: rowId, data: audit, merge: false },
    ]);
  } catch (error) {
    if (error?.code === "ORDER_WRITE_CONFLICT") {
      throw new CustomerDeleteError("customer_changed", 409);
    }
    throw error;
  }

  return {
    customerId: id,
    identifier: named,
    identifierType: kind,
    ordersOnDocument: audit.ordersOnDocument,
    auditId: rowId,
  };
}

/**
 * يرفض لو فيه مستند عميل تاني لنفس الشخص (نفس الإيميل بأي حالة حروف، أو
 * نفس الهاتف بأي صيغة، أو معرّف مستند بيطابق التاني) — ويستخدم **نفس**
 * تعريف الهوية اللي المطابق بيستخدمه.
 *
 * ليه قراءة كاملة مش استعلامات مساواة: Firestore بيعمل مساواة حرفية على
 * النص، فـ"WindEGP@gmail.com" و"windegp@gmail.com" مستندين مختلفين
 * للاستعلام ونفس العميل للمطابق، وكذلك "+201055351494" و"01055351494".
 * استعلامات مساواة بصيغ محددة كانت هتسيب حالات تهرب. القراءة مسوّرة
 * (DUPLICATE_SCAN_MAX_PAGES)، ولو ناقصة أو فاشلة → رفض.
 */
async function assertSingleDocument(store, id, customer) {
  const target = identitySets(id, customer);
  let listing;
  try {
    listing = await store.listAll(CUSTOMERS_COLLECTION, { maxPages: DUPLICATE_SCAN_MAX_PAGES });
  } catch (error) {
    throw new CustomerDeleteError("duplicate_check_failed", 503, error?.code || null);
  }
  const documents = Array.isArray(listing?.documents) ? listing.documents : [];
  const duplicates = [];
  for (const row of documents) {
    if (!row?.id || row.id === id) continue;
    if (sharesIdentity(target, identitySets(row.id, row.data || {}))) duplicates.push(row.id);
  }
  if (duplicates.length) {
    throw new CustomerDeleteError("ambiguous_customer_documents", 409, duplicates);
  }
  if (listing?.truncated === true) {
    // فيه مستندات ما اتقرأتش: مفيش ضمان، فمفيش حذف.
    throw new CustomerDeleteError("duplicate_check_incomplete", 409, {
      scanned: documents.length,
      maxPages: DUPLICATE_SCAN_MAX_PAGES,
    });
  }
}
