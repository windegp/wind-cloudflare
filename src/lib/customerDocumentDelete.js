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
// كل الدوال هنا بتستقبل `store` (get/query/commit) فتُختبر بمخزن وهمي
// بلا شبكة — نفس نمط `adminWrites`.

import { getCairoTimestamp } from "@/lib/analytics-helpers";
import { AUDIT_COLLECTION } from "@/lib/adminWrites";

export const CUSTOMERS_COLLECTION = "Customers";

// نفس سطر `adminWrites`: معرّفات شوبيفاي بتبدأ بـ"#" فالسطر بيسمح بها.
// ممنوع أي wildcard: الحذف بالمعرّف الحرفي وحده.
const DOC_ID = /^#?[A-Za-z0-9_.@+-]{1,254}$/;
const WILDCARD = /[*%]/;
const MAX_IDENTIFIER = 254;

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
 * 01055351494 و+201055351494 و00201055351494 كلهم مفتاح واحد.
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
  if (kind === "email") {
    const email = value.toLowerCase();
    return email === emailOf(customer) || email === String(customerId || "").toLowerCase();
  }
  if (kind === "phone") {
    const key = phoneKey(value);
    if (!key) return false;
    const stored = phoneOf(customer);
    if (stored && phoneKey(stored) === key) return true;
    // عميل مفتاح مستنده هو الرقم نفسه (checkout/page.js)
    return phoneKey(customerId) === key && digitsOnly(customerId).length >= 8;
  }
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
 *   409 identifier_mismatch | ambiguous_customer_documents
 *   503 duplicate_check_failed (تعذّرت قراءة تكرارات الإيميل/الهاتف)
 *
 * ما يُكتب: حذف `Customers/{id}` + صف تدقيق في `WindAdminAudit`، في
 * **commit واحد** — إما الاتنين أو لا شيء. مفيش أي كتابة تانية.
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
  // منهم ونسيب التاني. قراءة فاشلة كذلك = رفض (fail closed).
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
  await store.commit([
    { collection: CUSTOMERS_COLLECTION, id, delete: true },
    { collection: AUDIT_COLLECTION, id: rowId, data: audit, merge: false },
  ]);

  return {
    customerId: id,
    identifier: named,
    identifierType: kind,
    ordersOnDocument: audit.ordersOnDocument,
    auditId: rowId,
  };
}

/**
 * يرفض لو فيه مستند عميل تاني بنفس الإيميل أو نفس الهاتف: الحذف لازم
 * يخص مستندًا واحدًا بالضبط. استعلامات مسوّرة (limit 3) وبلا أي كتابة.
 */
async function assertSingleDocument(store, id, customer) {
  const found = [];
  const email = emailOf(customer);
  const phone = phoneOf(customer);
  const probes = [];
  if (email) probes.push({ field: "Email", value: email });
  if (phone) {
    probes.push({ field: "Phone", value: phone });
    const digits = digitsOnly(phone);
    if (digits && digits !== phone) probes.push({ field: "Phone", value: digits });
  }
  // مستند مفتاحه الإيميل أو الرقم بلا الحقل المقابل: نجرّب المعرّف نفسه،
  // وإلا ممكن يفوتنا مستند تاني بنفس الإيميل/الهاتف.
  const idText = String(id || "");
  if (idText.includes("@") && !probes.some((p) => p.field === "Email")) {
    probes.push({ field: "Email", value: idText.toLowerCase() });
  }
  const idDigits = digitsOnly(idText);
  if (idDigits.length >= 8 && !probes.some((p) => p.field === "Phone")) {
    probes.push({ field: "Phone", value: idDigits });
  }
  for (const probe of probes) {
    let rows;
    try {
      rows = await store.query(CUSTOMERS_COLLECTION, {
        filters: [{ field: probe.field, op: "EQUAL", value: probe.value }],
        limit: 3,
      });
    } catch (error) {
      throw new CustomerDeleteError("duplicate_check_failed", 503, error?.code || null);
    }
    for (const row of rows || []) {
      if (row?.id && row.id !== id) found.push(row.id);
    }
  }
  if (found.length) {
    throw new CustomerDeleteError("ambiguous_customer_documents", 409, found);
  }
}
