// ============================================
// 👤 حساب العميل — على مستند Customers الموجود
// ============================================
//
// مفيش كولكشن عملاء جديد. الحساب = 4 حقول بتتضاف بـmerge على المستند
// الموجود (أو مستند جديد لو العميل جديد).
//
// مفتاح المستند تاريخيًا: الإيميل لو موجود، وإلا أرقام الهاتف
// (checkout/page.js:885). فقبل إنشاء حساب بنبحث بالهاتف والإيميل مع بعض:
//   - مستند واحد  → الحساب عليه.
//   - مستندان أو أكتر → حالة غامضة، بتتحوّل للأدمن للدمج اليدوي،
//     وممنوع ننشئ مستند تالت.
//   - ولا حاجة → مستند جديد بمفتاح الإيميل لو موجود، وإلا الهاتف.

import { serverOrderStore } from "@/lib/serverOrderStore";
import { digitsOnly } from "@/lib/otp";
import { isCustomerVisibleOrder, parseOrderTime, phoneVariants } from "@/lib/accountOrders";

export const CUSTOMERS_COLLECTION = "Customers";

/** الحقول الأربعة الوحيدة اللي الحساب بيضيفها. */
export const ACCOUNT_FIELDS = Object.freeze([
  "accountCreatedAt",
  "accountPhone",
  "marketingOptIn",
  "lastLoginAt",
]);

/**
 * تطبيع رقم مصري: أرقام فقط، مع إزالة مقدمة الدولة.
 * بيرجع 11 رقم بصيغة 01xxxxxxxxx، أو "" لو مش رقم موبايل مصري.
 */
export function normalizeAccountPhone(value) {
  let digits = digitsOnly(value);
  if (!digits) return "";
  if (digits.startsWith("0020")) digits = digits.slice(4);
  else if (digits.startsWith("20") && digits.length === 12) digits = `0${digits.slice(2)}`;
  if (digits.length === 10 && digits.startsWith("1")) digits = `0${digits}`;
  return /^01[0-9]{9}$/.test(digits) ? digits : "";
}

function emailKey(email) {
  const clean = String(email ?? "").trim().toLowerCase();
  return /^[A-Za-z0-9_.@+-]{3,254}$/.test(clean) && clean.includes("@") ? clean : "";
}

/**
 * كل مستندات العملاء اللي ممكن تكون لنفس الشخص.
 * بيرجع مصفوفة معرّفات بدون تكرار.
 */
export async function findCustomerDocuments({
  phone,
  email,
  rawPhone,
  store = serverOrderStore,
} = {}) {
  const ids = new Set();
  const normalizedPhone = normalizeAccountPhone(phone || rawPhone);
  const key = emailKey(email);

  if (key) {
    const byEmail = await store.get(CUSTOMERS_COLLECTION, key).catch(() => null);
    if (byEmail) ids.add(key);
  }
  if (normalizedPhone) {
    const byPhoneId = await store.get(CUSTOMERS_COLLECTION, normalizedPhone).catch(() => null);
    if (byPhoneId) ids.add(normalizedPhone);
    const variants = new Set([normalizedPhone]);
    const raw = digitsOnly(rawPhone || "");
    if (raw) variants.add(raw);
    for (const value of variants) {
      const rows = await store
        .query(CUSTOMERS_COLLECTION, {
          filters: [{ field: "Phone", op: "EQUAL", value }],
          limit: 5,
        })
        .catch(() => []);
      for (const row of rows) if (row?.id) ids.add(row.id);
    }
  }
  return [...ids];
}

/**
 * قرار المستند الهدف:
 *   { status: "existing", id }        — مستند واحد
 *   { status: "ambiguous", ids }      — أكتر من واحد: دمج إداري
 *   { status: "new", id }             — مفيش: مفتاح جديد
 *   { status: "invalid" }             — لا هاتف صالح ولا إيميل
 */
export async function resolveAccountTarget({ phone, email, rawPhone, store = serverOrderStore } = {}) {
  const normalizedPhone = normalizeAccountPhone(phone || rawPhone);
  const key = emailKey(email);
  if (!normalizedPhone && !key) return { status: "invalid" };
  const ids = await findCustomerDocuments({ phone: normalizedPhone, email: key, rawPhone, store });
  if (ids.length === 1) return { status: "existing", id: ids[0] };
  if (ids.length > 1) return { status: "ambiguous", ids };
  return { status: "new", id: key || normalizedPhone };
}

/**
 * يختم `accountCreatedAt` عند تسجيل دخول ناجح بـOTP — إن كان غائبًا.
 *
 * لماذا هنا: `attachAccountFields` كان يُنادى من `/api/account/register` وحده
 * (‏`register/route.js:64`)، ولا شيء في الواجهة ينادي ذلك المسار — تسجيل الدخول
 * يجري عبر `otp/request` + `otp/verify`، و`verify` كان يكتب الجلسة فقط. فكل
 * حساب دخل بـOTP بقي بلا `accountCreatedAt`، ومنه حساب إسلام.
 *
 * ولا ننشئ مستند عميل عند الدخول: مستند جديد بلا سبب يخلق تكرارًا يحتاج دمجًا
 * إداريًا (‏`customerAccount.js:5-13`). إن لم نجد مستندًا واحدًا واضحًا، لا نكتب
 * شيئًا ونعيد السبب — والدخول لا يفشل بسبب ذلك.
 */
/** "YYYY-MM-DD HH:MM:SS" بتوقيت القاهرة — نفس صيغة `"Created at"` على الطلبات. */
function cairoTimestampFrom(ms) {
  const cairo = new Date(new Date(ms).toLocaleString("en-US", { timeZone: "Africa/Cairo" }));
  const pad = (value) => String(value).padStart(2, "0");
  return `${cairo.getFullYear()}-${pad(cairo.getMonth() + 1)}-${pad(cairo.getDate())} ${pad(cairo.getHours())}:${pad(cairo.getMinutes())}:${pad(cairo.getSeconds())}`;
}

/**
 * أقدم طلب لهذا الهاتف — مصدر تاريخ الحساب للحسابات القائمة.
 *
 * الأولوية: استعلام مرتّب تصاعديًا بحدّ صف واحد (قراءة واحدة). إن رفضه
 * Firestore (فهرس بالاتجاه الآخر) نعود لقراءة بلا ترتيب ونأخذ الأقدم
 * في الذاكرة — حتى ١٠٠ قراءة، ولا يفشل الدخول في الحالتين.
 */
async function readOldestOrderMs(phone, { store = serverOrderStore } = {}) {
  for (const value of phoneVariants(phone)) {
    const ordered = await store
      .query("Orders", {
        filters: [{ field: "Phone", op: "EQUAL", value }],
        orderBy: { field: "Created at", direction: "ASCENDING" },
        // عشر بدل واحدة: أول مستند قد يكون سلة متروكة، وتاريخ الحساب لا يُبنى عليها.
        limit: 10,
      })
      .catch(() => null);
    if (ordered && ordered.length) {
      for (const row of ordered) {
        if (!isCustomerVisibleOrder(row)) continue;
        const at = parseOrderTime(row?.data?.["Created at"]);
        if (at !== null) return at;
      }
    }
    // الاحتياطي البطيء فقط إن رفض Firestore الاستعلام المرتّب (لا إن رجع فارغًا).
    if (ordered !== null) continue;
    const page = await store
      .query("Orders", { filters: [{ field: "Phone", op: "EQUAL", value }], limit: 100 })
      .catch(() => []);
    let oldest = null;
    for (const row of page) {
      if (!isCustomerVisibleOrder(row)) continue;
      const at = parseOrderTime(row?.data?.["Created at"]);
      if (at !== null && (oldest === null || at < oldest)) oldest = at;
    }
    if (oldest !== null) return oldest;
  }
  return null;
}

/**
 * هل يوجد طلب **أقدم** من تاريخ الحساب المخزَّن؟ إن وُجد، هذا تاريخ الحساب
 * الصحيح. الاستعلام مقيَّد بالتاريخ المخزَّن (`"Created at" < stored`) وبحدّ
 * صف واحد، فيرجع فارغًا فورًا حين لا يوجد ما هو أقدم — وهو الفحص الأرخص
 * الممكن: قراءة واحدة + استعلام واحد بلا كتابة في الحالة الطبيعية.
 */
async function readOldestOrderBefore(phone, beforeMs, { store = serverOrderStore } = {}) {
  const before = cairoTimestampFrom(beforeMs);
  for (const value of phoneVariants(phone)) {
    const rows = await store
      .query("Orders", {
        filters: [
          { field: "Phone", op: "EQUAL", value },
          { field: "Created at", op: "LESS_THAN", value: before },
        ],
        orderBy: { field: "Created at", direction: "ASCENDING" },
        limit: 10,
      })
      .catch(() => null);
    if (rows && rows.length) {
      for (const row of rows) {
        if (!isCustomerVisibleOrder(row)) continue;
        const at = parseOrderTime(row?.data?.["Created at"]);
        if (at !== null && at < beforeMs) return at;
      }
    }
    // الاحتياطي البطيء فقط إن رفض Firestore الاستعلام المرتّب.
    if (rows !== null) continue;
    const page = await store
      .query("Orders", { filters: [{ field: "Phone", op: "EQUAL", value }], limit: 100 })
      .catch(() => []);
    let oldest = null;
    for (const row of page) {
      if (!isCustomerVisibleOrder(row)) continue;
      const at = parseOrderTime(row?.data?.["Created at"]);
      if (at !== null && at < beforeMs && (oldest === null || at < oldest)) oldest = at;
    }
    if (oldest !== null) return oldest;
  }
  return null;
}

/**
 * يختم `accountCreatedAt` عند تسجيل دخول ناجح بـOTP — ويصحّحه إن كان متأخرًا.
 *
 * التاريخ الصحيح هو **أقدم طلب** للعميل (بداية تاريخه في المتجر). وحين يكون
 * التاريخ المخزَّن أحدث من أقدم طلب — كما حدث لمن دخل في النافذة بين نشر
 * الختم بلحظة الدخول ونشر الختم من أقدم طلب — يُصحَّح تلقائيًا عند الدخول
 * التالي. لا سكربت ولا تعديل يدوي.
 *
 * ولا ننشئ مستند عميل عند الدخول، ولا ندمج مستندين، وفشل الختم لا يفشل الدخول.
 */
export async function stampAccountLogin({ phone, now = Date.now(), store = serverOrderStore } = {}) {
  const normalizedPhone = normalizeAccountPhone(phone);
  if (!normalizedPhone) return { stamped: false, reason: "invalid_phone" };

  // المسار السريع: مستند مفتاحه الهاتف.
  const direct = await store.get(CUSTOMERS_COLLECTION, normalizedPhone).catch(() => null);
  const directMs = parseOrderTime(direct?.data?.accountCreatedAt);
  if (directMs !== null) {
    const olderMs = await readOldestOrderBefore(normalizedPhone, directMs, { store });
    if (olderMs === null) return { stamped: false, reason: "already_set" };
    await attachAccountFields({
      id: normalizedPhone,
      phone: normalizedPhone,
      now,
      accountCreatedAtMs: olderMs,
      forceAccountCreatedAt: true,
      store,
    });
    return { stamped: true, corrected: true, id: normalizedPhone, accountCreatedAtMs: olderMs };
  }

  const target = await resolveAccountTarget({ phone: normalizedPhone, email: "", store });
  if (target.status === "ambiguous") return { stamped: false, reason: "ambiguous_customer_documents" };
  if (target.status === "invalid") return { stamped: false, reason: "invalid_phone" };
  if (target.status === "new") return { stamped: false, reason: "no_customer_document" };

  // مستند موجود بمفتاح آخر (إيميل): قد يحمل تاريخًا يحتاج تصحيحًا كذلك.
  if (target.id !== normalizedPhone) {
    const doc = await store.get(CUSTOMERS_COLLECTION, target.id).catch(() => null);
    const storedMs = parseOrderTime(doc?.data?.accountCreatedAt);
    if (storedMs !== null) {
      const olderMs = await readOldestOrderBefore(normalizedPhone, storedMs, { store });
      if (olderMs === null) return { stamped: false, reason: "already_set" };
      await attachAccountFields({
        id: target.id,
        phone: normalizedPhone,
        now,
        accountCreatedAtMs: olderMs,
        forceAccountCreatedAt: true,
        store,
      });
      return { stamped: true, corrected: true, id: target.id, accountCreatedAtMs: olderMs };
    }
  }

  // بلا تاريخ: أقدم طلب، وإلا لحظة الدخول.
  const oldestMs = await readOldestOrderMs(normalizedPhone, { store });
  await attachAccountFields({
    id: target.id,
    phone: normalizedPhone,
    now,
    accountCreatedAtMs: oldestMs,
    store,
  });
  return { stamped: true, id: target.id, accountCreatedAtMs: oldestMs ?? now };
}

/**
 * كتابة الحقول الأربعة على المستند (merge). المستند الجديد بيتعمل
 * بمفتاح الحساب، وباقي حقول العميل بتتكمل زي ما هي من الـcheckout.
 */
export async function attachAccountFields({
  id,
  phone,
  marketingOptIn,
  now = Date.now(),
  accountCreatedAtMs = null,
  forceAccountCreatedAt = false,
  store = serverOrderStore,
} = {}) {
  if (!id) return false;
  const existing = await store.get(CUSTOMERS_COLLECTION, id).catch(() => null);
  const iso = new Date(now).toISOString();
  const data = {
    accountCreatedAt: !forceAccountCreatedAt && existing?.data?.accountCreatedAt
      ? existing.data.accountCreatedAt
      : new Date(accountCreatedAtMs ?? now).toISOString(),
    accountPhone: normalizeAccountPhone(phone) || existing?.data?.accountPhone || "",
    lastLoginAt: iso,
  };
  if (marketingOptIn && typeof marketingOptIn === "object") {
    data.marketingOptIn = {
      accepted: marketingOptIn.accepted === true,
      source: String(marketingOptIn.source || "account_register").slice(0, 60),
      text: String(marketingOptIn.text || "").slice(0, 400),
      at: iso,
    };
  }
  const write = existing
    ? { collection: CUSTOMERS_COLLECTION, id, version: existing.version, merge: true, data }
    : { collection: CUSTOMERS_COLLECTION, id, create: true, data };
  await store.commit([write]);
  return true;
}
