// ============================================
// 🧾 طلبات الحساب — قراءة فقط
// ============================================
//
// المرحلة الأولى: لا مجموعات جديدة ولا أي كتابة. الطلبات تُقرأ من `Orders`
// بمطابقة الهاتف، داخل نافذة زمنية واحدة: **آخر ستة أشهر**، ولا شيء أقدم.
//
// لماذا نافذة ولا تاريخ إنشاء حساب: قرار إسلام في ٢٠٢٦-١٢-٢٢ — يرى العميل
// طلباته الستة أشهر الأخيرة، وما قبلها لا يظهر إطلاقًا. النافذة تحدّ التعرّض،
// والتعتيم يحدّ ما يُرى داخل النافذة.
//
// التعتيم: الطلب الأقدم من إنشاء الحساب (أي طلب سبق الحساب ولم يُطالَب به)
// يظهر **بلا رقم طلب وبلا حالة**: تاريخ وإجمالي فقط، لأنهما لا يعرّفان أحدًا
// ولا يُتيحان فعلًا. رقم الطلب هو مفتاح التتبع، فإخفاؤه يمنع صاحب رقم مُعاد
// استخدامه من الوصول إلى تفاصيل طلب ليس له. يُظهَر الرقم بعد إدخاله من
// بريد العميل (القرار «ب»). أُكِّد مرة أخرى في ٢٠٢٦-١٢-٢٧ (تليجرام 276605846)
// بعد تجربة الإخفاء الكامل: الصف المعتّم يبقى صفًّا معتّمًا، لا يختفي.
//
// بعد الربط: طلبات الرقم وطلبات حساب جوجل الأقدم من إنشاء الحساب تظهر معتّمة
// بنفس القاعدة، والربط ما بيفكّش تعتيم أي صف (قرار ٢٠٢٦-١٢-٢٧، تليجرام 276674380).
//
// لا نستعلم بترتيب على `Created at` كي لا نعتمد على فهرس مركّب جديد؛ نقرأ
// بمطابقة الهاتف وحدها (فهرس حقل واحد، مستخدم أصلًا في الكود) ثم نرتّب في
// الذاكرة على ٢٠ صفًّا كحد أقصى.

import { serverOrderStore } from "@/lib/serverOrderStore";
import { isCustomerHiddenOrder } from "@/lib/orderHiding";
import { orderKind, ORDER_KINDS } from "@/lib/ordersListState";
import { orderStatusKey } from "@/lib/orderTracking";
import { formatDate } from "@/app/account/accountFormat";

// صفحة صغيرة عن قصد: كل صفحة تقرأ ١٠ مستندات فقط من `Orders`، لا كل طلبات
// العميل. الحساب الذي له ٦٠ طلبًا يكلّف ١٠ قراءات ليرى الأولى، و١٠ لكل صفحة
// بعدها — بدل ١٠٠ قراءة في كل زيارة.
export const ACCOUNT_ORDERS_PAGE_SIZE = 10;
// الحدّ الأعلى للصفحة الواحدة إن طلبت الواجهة أكبر (لا يزيد عن ٢٥).
export const ACCOUNT_ORDERS_MAX_PAGE_SIZE = 25;
export const ACCOUNT_ORDERS_LIMIT = 20;
// سقف واحد للقائمة والمراجعة معًا: نفس الرقم في كل مكان، فلا تعرض المراجعة
// رقمًا أكبر من اللي القائمة هتعرضه. (٢٠ صفحة × ١٠ صفوف = أقصى ما يقرأه
// `listAllAccountOrders` أصلًا.)
export const ACCOUNT_ORDERS_LIST_MAX = 200;
// ١٨٢ يومًا = ستة أشهر بالسنة الميلادية المتوسطة (٣٦٥.٢٥ / ٢).
export const ACCOUNT_ORDERS_WINDOW_DAYS = 182;
const DAY_MS = 24 * 60 * 60 * 1000;

/** بداية النافذة: ستة أشهر قبل الآن. */
export function accountOrdersWindowStart(now = Date.now()) {
  return now - ACCOUNT_ORDERS_WINDOW_DAYS * DAY_MS;
}
export const CUSTOMERS_COLLECTION = "Customers";

/**
 * مستند `Orders` هذا طلب حقيقي؟ نفس التصنيف الواحد الذي تستخدمه تبويبات الأدمن
 * (`orderKind`)، فلا يتكرر تعريف «ما هو الطلب» في مكانين.
 *
 * كان الاستعلام يقرأ بفلتر الهاتف وحده، والسلة المتروكة تُكتب في `Orders` بنفس
 * الهاتف وبنفس شكل الصف (`buildAbandonedDraft` في cartRecoveryStore.js:55-78)،
 * فكانت تظهر في صفحة الحساب كطلب. وحالتها `abandoned`/`converted` غير موجودة في
 * `STATUS_LABELS` (accountFormat.js:6-10) فتُعرض «غير محدد» (OrderDetails.js:17).
 */
export const isCustomerVisibleOrder = (row) => orderKind(row?.data || {}) === ORDER_KINDS.ORDER;

/**
 * هل الصف يظهر أصلًا في القائمة (قبل سؤال «مكشوف ولا معتّم»):
 *   ١) طلب حقيقي: لا سلة متروكة ولا مسودة ولا محوَّلة ولا محذوفة؛
 *   ٢) تاريخ الطلب مقروء وداخل نافذة آخر ١٨٢ يومًا (نفس نافذة صفحة الطلبات).
 * تاريخ غير مقروء = لا إثبات ⇒ لا عرض (فشل مغلق). وبعد كده `mapOrderRow` هي
 * اللي تقرر التعتيم: الأقدم من إنشاء الحساب يظهر بلا رقم ولا حالة ولا منتجات.
 */
export function isWindowVisibleOrder(row, { now = Date.now() } = {}) {
  if (!isCustomerVisibleOrder(row)) return false;
  const at = parseOrderTime(row?.data?.["Created at"]);
  if (at === null) return false;
  return at >= accountOrdersWindowStart(now);
}

/** يحوّل "YYYY-MM-DD HH:MM:SS" أو ISO إلى ميلي ثانية، أو null. */
const CAIRO_TIME_ZONE = "Africa/Cairo";
const cairoPartsFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: CAIRO_TIME_ZONE, hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit",
});

/** فرق القاهرة عن UTC عند لحظة معيّنة — ساعتان شتاءً وثلاث صيفًا. */
export function cairoOffsetMs(utcMs) {
  const parts = cairoPartsFormatter.formatToParts(new Date(utcMs));
  const value = (type) => Number(parts.find((part) => part.type === type)?.value);
  const wallAsUtc = Date.UTC(
    value("year"), value("month") - 1, value("day"),
    value("hour"), value("minute"), value("second"),
  );
  return wallAsUtc - Math.floor(utcMs / 1000) * 1000;
}

/**
 * «YYYY-MM-DD HH:MM[:SS]» بتوقيت القاهرة → اللحظة الحقيقية.
 *
 * هذا هو توقيت كتابة `"Created at"` على الطلبات (`getCairoTimestamp` في
 * `analytics-helpers.js`). قراءته بتوقيت المنطقة المحلية للتنفيذ — وهي UTC على
 * Workers — تُزيح كل طلب ساعتين شتاءً وثلاثًا صيفًا.
 */
export function parseCairoWallClock(raw) {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(raw);
  if (!match) return null;
  const [, year, month, day, hour, minute, second] = match;
  const wallAsUtc = Date.UTC(
    Number(year), Number(month) - 1, Number(day),
    Number(hour), Number(minute), Number(second || 0),
  );
  // تقدير أولي بفرق القاهرة عند اللحظة نفسها، ثم تصحيح واحد يعبر حدود الصيفي.
  let ms = wallAsUtc - cairoOffsetMs(wallAsUtc);
  ms = wallAsUtc - cairoOffsetMs(ms);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * وقت الطلب بالميللي ثانية. قيمة بتوقيت صريح (`Z` أو `±HH:MM`) لحظة حقيقية
 * كما هي (هكذا تُكتب `accountCreatedAt`)، وقيمة بلا منطقة تُقرأ كتوقيت القاهرة.
 */
export function parseOrderTime(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)) {
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? parsed : null;
  }
  const cairo = parseCairoWallClock(raw);
  if (cairo !== null) return cairo;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * تاريخ إنشاء الحساب لهذا الهاتف.
 *
 * كان يقرأ `Customers/{phone}` مباشرة — وهذا خطأ: مفتاح مستند العميل تاريخيًا
 * هو **الإيميل** لو وُجد، وإلا الهاتف (customerAccount.js:5-13). فعميل مسجَّل
 * بإيميل لا مستند له تحت مفتاح الهاتف، فيعود التاريخ فارغًا وتظهر «عضو منذ»
 * خالية. الترتيب الآن: مستند بالهاتف، ثم استعلام بالحقل `Phone`، ثم
 * `accountPhone` — كلها مساواة واحدة على فهرس تلقائي.
 */
/**
 * وصف مختصر للخطأ كما يُعرض على الشاشة: الاسم وأول ١٢٠ حرفًا من الرسالة.
 * بلا stack وبلا مسارات: رسالة الخطأ فقط، مضغوطة في سطر واحد.
 */
export function describeError(error) {
  if (!error) return "";
  const name = typeof error.name === "string" && error.name ? error.name : "Error";
  const message = typeof error.message === "string" ? error.message : String(error);
  return `${name}: ${message}`.replace(/\s+/g, " ").trim().slice(0, 120);
}

// ٢٥ مستندًا للصفحة، و٤٠ صفحة كحد أقصى = ١٠٠٠ مستند لكل فلتر. تجاوز السقف
// (أي رقم عنده أكتر من ١٠٠٠ مستند مطابق) = قراءة غير مكتملة ⇒ ambiguous، ومفيش
// تاريخ يُعتمد. مفيش أي تفسير للقراءة الجزئية كتاريخ صالح.
const CUSTOMER_SCAN_PAGE = 25;
const CUSTOMER_SCAN_MAX_PAGES = 40;

/**
 * كل المستندات المطابقة لفلتر واحد — بصفحات صريحة، مش صفحة واحدة بحدّ ثابت.
 *
 * ليه: `limit` واحد معناه إن أي مستند مطابق بعد الحدّ بيتقرأش، فيمر تعارض
 * حقيقي كأن المستندات كلها متطابقة. القاعدة هنا: إما نقرأ الكل، أو نعلن أن
 * القراءة غير مكتملة (`complete: false`) ولا نعتمد أي تاريخ. الصفحات بـ
 * `offset` (والمخزن يقبل حتى ١٠٠٠٠) وبلا `orderBy`: ترتيب Firestore الافتراضي
 * بـ`__name__` ثابت، فمافيش صف يتكرر أو يتخطّى.
 */
async function readAllCustomerMatches(store, filter) {
  const rows = [];
  for (let page = 0; page < CUSTOMER_SCAN_MAX_PAGES; page += 1) {
    const batch = await store.query(CUSTOMERS_COLLECTION, {
      filters: [filter], limit: CUSTOMER_SCAN_PAGE, offset: page * CUSTOMER_SCAN_PAGE,
    });
    // مخزن بيرجّع غير مصفوفة = قراءة فاشلة، مش «مفيش مستندات»: نرمي فيتحوّل
    // لـ`state: "error"`، وممنوع ينزل `missing`.
    if (!Array.isArray(batch)) throw Object.assign(new Error("invalid_query_result"), { code: "INVALID_QUERY_RESULT" });
    rows.push(...batch);
    if (batch.length < CUSTOMER_SCAN_PAGE) return { rows, complete: true };
  }
  return { rows, complete: false };
}

/** آخر ١٠ أرقام من الرقم — مفتاح مقارنة بين صيغ الهاتف المختلفة. */
const phoneKey = (value) => {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : digits;
};

/**
 * تاريخ إنشاء الحساب لهذا الرقم، **بحالته**.
 *
 * `state`:
 *   ok        — تاريخ مخزَّن واحد صالح (أو كل المستندات المطابقة بنفس التاريخ)
 *   missing   — مفيش مستند، أو المستند بلا `accountCreatedAt`
 *   ambiguous — تعارض: أكتر من مستند مطابق باختلاف (تاريخان مختلفان، أو واحد
 *               بتاريخ وواحد بلا تاريخ، أو تاريخ تالف، أو رقم هاتف مختلف)، أو
 *               قراءة غير مكتملة (`incomplete_scan`) فلا نعرف إن كان فيه غيرهم
 *
 * ليه: قبل كده كان بياخد **أول** مستند يلقاه. مع مستندين لنفس الرقم، اختيار
 * الأقدم بيوسّع الكشف (طلبات أكتر تظهر)، واختيار الأحدث بيخفي حق العميل —
 * فالاتنين تخمين. التعارض هنا يعني: مفيش كشف تفاصيل، والحالة تُعلَن للمستخدم.
 * ولا دمج ولا تعديل لأي مستند — قراءة فقط.
 */
export async function readAccountCreatedAtDetailed(phone, { store = serverOrderStore } = {}) {
  if (!phone) return { value: null, error: "", detail: "", state: "missing", ids: [] };
  const wanted = phoneKey(phone);
  const pick = (data) => (typeof data?.accountCreatedAt === "string" && data.accountCreatedAt ? data.accountCreatedAt : null);
  const candidates = new Map();
  try {
    const add = (row) => { if (row?.id && !candidates.has(row.id)) candidates.set(row.id, row); };
    // كل المصادر بالتوازي: مستند بمفتاح الهاتف، ثم `accountPhone` (القيمة
    // المطبَّعة التي يكتبها مسار الحساب)، ثم `Phone` بكل صيغه. التوازي يحافظ
    // على زمن تحميل قريب من قراءة واحدة.
    const filters = [];
    for (const field of ["accountPhone", "Phone"]) {
      for (const value of phoneVariants(phone)) filters.push({ field, op: "EQUAL", value });
    }
    const [direct, ...scans] = await Promise.all([
      store.get(CUSTOMERS_COLLECTION, phone),
      ...filters.map((filter) => readAllCustomerMatches(store, filter)),
    ]);
    // مستند القراءة المباشرة مفتاحه الرقم نفسه، حتى لو المخزن ما رجّعش `id`.
    if (direct) add({ ...direct, id: direct.id || phone });
    for (const scan of scans) for (const row of scan.rows) add(row);
    // قراءة غير مكتملة: ممكن يكون فيه مستند مطابق لم يُقرأ، فما ينفعش نعتبر
    // المقروء هو الكل. لا تاريخ، والحالة ambiguous.
    if (scans.some((scan) => !scan.complete)) {
      return { value: null, error: "", detail: "incomplete_scan", state: "ambiguous", ids: [...candidates.keys()] };
    }

    const docs = [...candidates.values()];
    const ids = docs.map((doc) => doc.id);
    if (!docs.length) return { value: null, error: "", detail: "", state: "missing", ids };

    const parsed = docs.map((doc) => {
      const raw = pick(doc.data);
      const ms = raw === null ? null : parseOrderTime(raw);
      // كل صيغ الهاتف على المستند: أي صيغة تشير لرقم مختلف = ملكية غير محسومة.
      const phones = [phoneKey(doc?.data?.accountPhone || ""), phoneKey(doc?.data?.Phone || "")].filter(Boolean);
      return { id: doc.id, raw, has: raw !== null, ms, phones };
    });

    // رقم هاتف مختلف على مستند مطابق = ملكية غير محسومة.
    if (wanted && parsed.some((entry) => entry.phones.some((value) => value !== wanted))) {
      return { value: null, error: "", detail: "phone_mismatch", state: "ambiguous", ids };
    }
    if (parsed.length === 1) {
      const only = parsed[0];
      if (!only.has) return { value: null, error: "", detail: "", state: "missing", ids };
      if (only.ms === null) return { value: null, error: "", detail: "invalid_date", state: "ambiguous", ids };
      return { value: only.raw, error: "", detail: "", state: "ok", ids };
    }
    // أكتر من مستند: لازم كلهم بنفس التاريخ الصالح، وإلا تعارض.
    if (parsed.some((entry) => !entry.has)) return { value: null, error: "", detail: "missing_on_some", state: "ambiguous", ids };
    if (parsed.some((entry) => entry.ms === null)) return { value: null, error: "", detail: "invalid_date", state: "ambiguous", ids };
    if (new Set(parsed.map((entry) => entry.ms)).size > 1) {
      return { value: null, error: "", detail: "different_dates", state: "ambiguous", ids };
    }
    return { value: parsed[0].raw, error: "", detail: "", state: "ok", ids };
  } catch (error) {
    // فشل قراءة المستندات: مش «مفيش تاريخ» — الحالة مجهولة، والحكم واحد:
    // مفيش كشف تفاصيل، ومفيش ربط.
    return { value: null, error: error?.code || "UNEXPECTED", detail: describeError(error), state: "error", ids: [] };
  }
}

/**
 * مستندات العميل اللي ممكن تكون لنفس الرقم — للمطابقة بالهوية.
 *
 * نفس مصادر `readAccountCreatedAtDetailed` بالحرف (قراءة مباشرة بالمفتاح،
 * ثم مسح `accountPhone` و`Phone` بكل صيغ الرقم)، لكن بترجّع المستندات نفسها
 * (عشان الإيميل المحفوظ) ومعها `complete`: قراءة ناقصة = حكم مجهول، مش «مفيش».
 */
export async function readCustomerDocumentsByPhone(phone, { store = serverOrderStore } = {}) {
  const candidates = new Map();
  const add = (row) => { if (row?.id && !candidates.has(row.id)) candidates.set(row.id, row); };
  const filters = [];
  for (const field of ["accountPhone", "Phone"]) {
    for (const value of phoneVariants(phone)) filters.push({ field, op: "EQUAL", value });
  }
  const [direct, ...scans] = await Promise.all([
    store.get(CUSTOMERS_COLLECTION, phone),
    ...filters.map((filter) => readAllCustomerMatches(store, filter)),
  ]);
  if (direct) add({ ...direct, id: direct.id || phone });
  for (const scan of scans) for (const row of scan.rows) add(row);
  return {
    docs: [...candidates.values()].map((row) => ({ id: row.id, data: row.data || {} })),
    complete: scans.every((scan) => scan.complete),
  };
}

export async function readAccountCreatedAt(phone, { store = serverOrderStore } = {}) {
  const { value } = await readAccountCreatedAtDetailed(phone, { store });
  return value;
}

/**
 * تاريخ أقدم طلب لهذا الهاتف — **مش** بديل لتاريخ الحساب ومش مستخدم في التعتيم
 * ولا في الربط ولا في «عضو منذ». مفيش أي caller في `src/` بيعتمد عليه؛ باقي
 * كأداة قراءة مستقلة (وبيستخدمه اختبارات فقط). لو استُخدم يومًا كتاريخ حساب
 * فهو بالظبط الفتح اللي بيسقط التعتيم: أي طلب قديم يبقى «بعد إنشاء الحساب».
 */
export async function readOldestOrderTime(phone, { store = serverOrderStore } = {}) {
  if (!phone) return null;
  for (const value of phoneVariants(phone)) {
    // عشر قراءات بدل واحدة: أول مستند قد يكون مسودة سلة، وليست «أقدم طلب».
    const rows = await store
      .query("Orders", {
        filters: [{ field: "Phone", op: "EQUAL", value }],
        orderBy: { field: "Created at", direction: "ASCENDING" },
        limit: 10,
      })
      .catch(() => []);
    for (const row of rows || []) {
      if (!isCustomerVisibleOrder(row)) continue;
      const at = parseOrderTime(row?.data?.["Created at"]);
      if (at !== null) return at;
    }
  }
  return null;
}

/**
 * تاريخ الحساب المستخدم في التعتيم والعرض: المخزَّن إن وُجد وصحّ، وإلا **لا
 * شيء** — مفيش أي بديل من تواريخ الطلبات.
 *
 * ليه مفيش بديل: تاريخ أقدم طلب مش إثبات ملكية. لو اعتمدناه كتاريخ حساب، أي
 * طلب قديم على الرقم يبقى «بعد إنشاء الحساب» فيُكشف، والتعتيم كله يسقط. عشان
 * كده غياب التاريخ = `ms: null` (فشل مغلق)، والحالة تُعلَن للمستخدم من
 * `readAccountCreatedAtDetailed` (missing/ambiguous/error)، والربط يترفض في
 * الحالتين (accountLink:١٤١).
 *
 * ومفيش هنا أي قراءة: الدالة بتحوّل القيمة المخزَّنة إلى مللي ثانية فقط، فما
 * بتلمسش `Orders` ولا بتكتب حاجة.
 */
/**
 * تاريخ إنشاء الحساب على مستند العميل المفتاح بالبريد — لجلسة جوجل.
 *
 * جلسة جوجل مالهاش رقم متحقق، فمسار الهاتف (`readAccountCreatedAtDetailed`)
 * ما ينفعش. المستند نفسه هو المصدر، وقراءة واحدة عليه: غياب الحقل = `null`
 * (فشل مغلق) زي أي مسار تاني.
 */
export async function readAccountCreatedAtByEmail(email, { store = serverOrderStore } = {}) {
  const id = String(email || "").trim().toLowerCase();
  if (!id) return null;
  const doc = await store.get(CUSTOMERS_COLLECTION, id).catch(() => null);
  const value = doc?.data?.accountCreatedAt;
  return typeof value === "string" && value ? value : null;
}

export async function resolveAccountDateMs(phone, { accountCreatedAt = null, store = serverOrderStore } = {}) {
  const storedMs = parseOrderTime(accountCreatedAt);
  if (storedMs !== null) return { ms: storedMs, source: "stored" };
  // لا تاريخ مخزَّن = لا قطع معروف → كل الطلبات القديمة تُعدّ غير مملوكة
  // فتُخفى (fail closed). كان الرجوع إلى أقدم طلب يُلغي الإخفاء كله.
  return { ms: null, source: "none" };
}

/**
 * طلبات الحساب: مطابقة الهاتف + بعد تاريخ إنشاء الحساب.
 * بترجع حقول العرض فقط، وبلا أي بيانات اتصال أو عنوان.
 */
/**
 * معرّف عرض للصف المعتّم لا يكشف الطلب: معرّف مستند `Orders` هنا بيحمل رقم
 * الطلب جواه (‏`WIND-1862…`)، فتمريره للمتصفح بيفكّ التعتيم من غير ما يبان.
 * بصمة ثابتة: نفس المستند يعطي نفس المعرّف في كل قراءة، فالتكرار بين القوائم
 * يتشال صح، والصف المعتّم ما بيتعرفش.
 */
/**
 * بصمة معرّف لصف معتّم: **HMAC-SHA256** بمفتاح سري على السيرفر (سرّ الجلسة
 * الموجود). مش دالة hash عادية: معرّفات الطلبات قابلة للتخمين، وبصمة بدون مفتاح
 * تسمح بمطابقة صف معتّم بطلبه المعروف وتكشفه. المفتاح ما بيخرجش من السيرفر،
 * والبصمة ثابتة لنفس المستند (فتُستخدم لإزالة التكرار) ومختلفة لأي مستند آخر.
 *
 * لو السرّ مش مضبوط في البيئة، بنولّد سرًّا عشوائيًا لهذه العملية: التعتيم
 * يفضل قائمًا (المعرّف ما بيتسرّبش)، وإزالة التكرار داخل الطلب الواحد تفضل
 * شغالة. الإنتاج دايمًا عنده `ACCOUNT_SESSION_SECRET`.
 */
let maskedKeyPromise = null;
function maskedKey() {
  if (!maskedKeyPromise) {
    const secret = String((typeof process !== "undefined" && process.env?.ACCOUNT_SESSION_SECRET) || "");
    const material = secret
      ? new TextEncoder().encode(secret)
      : crypto.getRandomValues(new Uint8Array(32));
    maskedKeyPromise = crypto.subtle.importKey("raw", material, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  }
  return maskedKeyPromise;
}

export async function maskedDisplayId(id) {
  const key = await maskedKey();
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`order:${String(id ?? "")}`));
  const bytes = new Uint8Array(signature).slice(0, 16);
  return `masked-${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/** صفّ عرض واحد — نفس القاعدة في المسارين: المرتّب والاحتياطي. */
/** صف العرض نفسه، مُصدَّر لمسار الإخفاء: نفس قاعدة التعتيم بالحرف، بلا نسخة تانية. */
export async function mapOrderRowForHide(row, accountMs) {
  return mapOrderRow(row, accountMs);
}

/**
 * قاعدة التعتيم في سطر واحد.
 *
 * بريد متحقَّق (جلسة جوجل أو كود البريد) = ملكية مثبتة: مفيش تعتيم أبدًا،
 * حتى لطلب أقدم من إنشاء الحساب — البريد اللي أكّده العميل هو نفس البريد
 * اللي اتسجل عليه الطلب.
 *
 * جلسة الرقم مختلفة: الرقم بيتعاد تدويره بين الناس، فطلب أقدم من تاريخ
 * الحساب ممكن يكون لصاحب الرقم القديم. القطع بالتاريخ يفضل هناك، والفشل
 * مغلق: تاريخ ناقص = صف معتَّم.
 */
export function isRowMasked({ ownershipProven = false, accountMs = null, createdAtMs = null } = {}) {
  if (ownershipProven === true) return false;
  const ownershipKnown = accountMs !== null && createdAtMs !== null;
  return !ownershipKnown || createdAtMs < accountMs;
}

async function mapOrderRow(row, accountMs, { amountsHidden = false, ownershipProven = false } = {}) {
  const data = row.data || {};
  const createdAtMs = parseOrderTime(data["Created at"]);
  const orderNumber = Number.isSafeInteger(Number(data["Order Number"])) ? Number(data["Order Number"]) : null;
  // طلب سبق إنشاء الحساب: يبقى مرئيًا داخل النافذة، لكن بلا رقم وبلا حالة.
  // فشل مغلق: التعتيم يحتاج إثباتين — تاريخ إنشاء الحساب وتاريخ الطلب.
  // إن غاب أحدهما أو تعذّر قراءته، لا نستطيع أن نقول إن الطلب لهذا الحساب،
  // فنُخفِي رقم الطلب وحالته ومنتجاته (يبقى التاريخ والإجمالي فقط).
  // `ownershipProven`: ملكية الهوية نفسها مثبتة من الجلسة (توكن جوجل موقّع)،
  // فمش محتاجين تاريخ حساب يتقارن بيه — الصف بتاع صاحبه بالتعريف.
  const masked = isRowMasked({ ownershipProven, accountMs, createdAtMs });
  // تاريخ الحساب غير متحقق ⇒ مفيش مبلغ ولا عملة على أي مسار، حتى لو
  // المستدعي نسي يمرّر amountsHidden. الفشل مغلق: الغياب يعني الإخفاء.
  const hideAmounts = amountsHidden === true || accountMs === null;
  // الفاتورة تأتي من المستند نفسه الذي قرأه الاستعلام: لا قراءة إضافية للفتح.
  const items = masked || !Array.isArray(data.lineItems) ? [] : data.lineItems
    .map((item) => ({
      // معرّف المنتج محفوظ في سطر الطلب وقت الشراء — لازم لإعادة الطلب
      // (السلة بتتحقق من المنتج بالسيرفر بالمعرّف ده).
      productId: String(item?.productId || item?.id || "").trim(),
      title: String(item?.productTitle || item?.name || "").trim(),
      quantity: Number(item?.quantity || 0),
      price: Number(item?.price || 0),
      size: String(item?.selectedSize || ""),
      color: String(item?.selectedColor || ""),
      image: String(item?.image || ""),
    }))
    .filter((item) => item.title);
  const number = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);
  return {
    // الصف المعتّم ما بياخدش معرّف المستند: المعرّف نفسه بيكشف رقم الطلب.
    id: masked ? await maskedDisplayId(row.id) : row.id,
    orderNumber: masked ? null : orderNumber,
    createdAtMs,
    // نفس مفتاح الحالة المستخدم في شريط المراحل: التجهيز أولًا ثم المالي.
    // قبل كده كان بيقرا `Financial Status` لوحده، فتغيير الأدمن لـ«تم الشحن»
    // ماكانش بيوصل للعميل خالص.
    status: masked ? "" : orderStatusKey(data),
    // طريقة الدفع بتُعرض بنص رسمي في تبويب الطلبات؛ الطلب المعتّم بلا طريقة دفع.
    paymentMethod: masked ? "" : String(data["Payment Method"] || ""),
    total: hideAmounts ? null : number(data.Total),
    currency: hideAmounts ? "" : String(data.Currency || "EGP"),
    amountHidden: hideAmounts,
    masked,
    items,
    subtotal: masked ? 0 : number(data.Subtotal),
    shipping: masked ? 0 : number(data.Shipping),
    discount: masked ? 0 : number(data["Discount Amount"]),
    discountLabel: masked ? "" : String(data["Discount Label"] || ""),
  };
}

/** وصل صفوف الطلبين بلا تكرار: نفس المستند قد يظهر في القائمتين. */
export function mergeOrderRows(primary = [], secondary = []) {
  const seen = new Set(primary.map((row) => row.id));
  return [...primary, ...secondary.filter((row) => !seen.has(row.id))];
}

/**
 * طلبات حساب Google كصفوف عرض.
 * `accountDateMs` بقى إلزاميًا في الاستخدام: أي طلب أقدم من إنشاء الحساب
 * **لا يظهر** بعد الربط (نفس قاعدة restrict)، مش معتّمًا — مستبعدًا.
 * طلب بلا تاريخ مقروء لا يمكن إثبات أنه بعد إنشاء الحساب، فيُستبعد كذلك.
 */
/** قراءة صفوف طلبات جوجل: مستند + صف عرضه، مرتّبة من الأحدث. */
async function readSubOrders(sub, { accountDateMs = null, amountsHidden = false, ownershipProven = false, store = serverOrderStore, limit = ACCOUNT_ORDERS_LIST_MAX, now = Date.now() } = {}) {
  if (!sub) return [];
  const rows = await store.query("Orders", {
    filters: [{ field: "accountGoogleSub", op: "EQUAL", value: sub }],
    limit,
  });
  // نفس قواعد العرض (نوع الطلب + نافذة الستة أشهر + تاريخ مقروء). والطلب الأقدم
  // من إنشاء الحساب **يظهر معتّمًا** عبر `mapOrderRow` — تاريخ وإجمالي فقط، بلا
  // رقم ولا حالة ولا منتجات — بنفس شكل صفوف الهاتف المعتّمة (قرار ٢٠٢٦-١٢-٢٧).
  const entries = await Promise.all(rows
    .filter((row) => isWindowVisibleOrder(row, { now }))
    // المخفي ما بيتبنيش أصلًا: ما بيوصلش للمتصفح ولا كمعتّم.
    .filter((row) => !isCustomerHiddenOrder(row.data))
    .map(async (row) => ({ row, mapped: await mapOrderRow(row, accountDateMs, { amountsHidden, ownershipProven }) })));
  return entries.sort((a, b) => (b.mapped.createdAtMs || 0) - (a.mapped.createdAtMs || 0));
}

/**
 * نفس الصفوف بصيغة آمنة لمكوّن العميل: الصف المعتّم بيوصله **التاريخ والإجمالي
 * بس** — بلا مستند ولا رقم طلب ولا حالة ولا منتجات، ومعرّفه بصمة مش معرّف
 * المستند (معرّف المستند مفتاح تتبع). التنضيف هنا على السيرفر لأن إخفاء الحقول
 * في JSX مش إخفاء: البيانات بتكون وصلت المتصفح أصلًا.
 */
export async function subOrderDocs(sub, options = {}) {
  const entries = await readSubOrders(sub, options);
  return entries.map(({ row, mapped }) => (mapped.masked ? {
    // `mapped.id` بصمة HMAC محسوبة أصلًا في `mapOrderRow`.
    id: mapped.id,
    masked: true,
    total: mapped.total,
    currency: mapped.currency,
    amountHidden: mapped.amountHidden === true,
    createdAtMs: mapped.createdAtMs,
    createdAtLabel: formatDate(mapped.createdAtMs),
  } : {
    id: row.id,
    masked: false,
    total: mapped.total,
    currency: mapped.currency,
    amountHidden: mapped.amountHidden === true,
    createdAtMs: mapped.createdAtMs,
    createdAtLabel: formatDate(mapped.createdAtMs),
    data: row.data,
  }));
}

/**
 * نفس الصفوف بصيغة العرض (رقم الطلب، الحالة، المنتجات، الإجمالي…) — للمراجعة
 * وللأي مكان بيرسم من الصف الجاهز. صفحة الحساب بترسم من `subOrderDocs` لأنها
 * محتاجة المستند نفسه (أسماء المنتجات ورابط «اطلبه مرة أخرى»).
 */
export async function subOrderRows(sub, options = {}) {
  const entries = await readSubOrders(sub, options);
  return entries.map(({ mapped }) => mapped);
}

/**
 * طلبات هوية بريد مؤكَّد: القراءة ببريد الطلب نفسه (`Email`، مطبَّع lowercase).
 * الملكية مثبتة بتأكيد البريد، فالصفوف بتوصل كاملة (`ownershipProven`)، ونفس
 * قواعد العرض: نوع الطلب + نافذة الستة أشهر + المخفي ما بيتبنيش.
 */
export async function listOrdersByEmail(email, { store = serverOrderStore, limit = ACCOUNT_ORDERS_LIST_MAX, now = Date.now() } = {}) {
  const wanted = String(email || "").trim().toLowerCase();
  if (!wanted) return [];
  const rows = await store.query("Orders", { filters: [{ field: "Email", op: "EQUAL", value: wanted }], limit });
  const entries = await Promise.all((rows || [])
    .filter((row) => isWindowVisibleOrder(row, { now }))
    .filter((row) => !isCustomerHiddenOrder(row.data))
    .map(async (row) => ({ row, mapped: await mapOrderRow(row, null, { ownershipProven: true }) })));
  return entries.sort((a, b) => (b.mapped.createdAtMs || 0) - (a.mapped.createdAtMs || 0)).map(({ mapped }) => mapped);
}

/**
 * طلبات مطابقة بالبريد، بنفس شكل صفوف `subOrderRows` وقواعد التعتيم نفسها.
 *
 * جلسة جوجل كانت بتقرا بالـ`accountGoogleSub` وحده، فطلب اتعمل بالإيميل قبل
 * أول دخول بجوجل ماكانش بيظهر — مع إن نفس البريد في جلسة كود الإيميل بيظهر.
 * البريد هنا جاي من توكن جوجل المتحقق، مش من إدخال العميل.
 */
export async function emailOrderRows(email, {
  accountDateMs = null, amountsHidden = false, store = serverOrderStore,
  limit = ACCOUNT_ORDERS_LIST_MAX, now = Date.now(),
} = {}) {
  const wanted = String(email || "").trim().toLowerCase();
  if (!wanted) return [];
  const rows = await store.query("Orders", {
    filters: [{ field: "Email", op: "EQUAL", value: wanted }], limit,
  }).catch(() => []);
  const entries = await Promise.all((rows || [])
    .filter((row) => isWindowVisibleOrder(row, { now }))
    .filter((row) => !isCustomerHiddenOrder(row.data))
    .map(async (row) => ({
      row,
      mapped: await mapOrderRow(row, accountDateMs, { amountsHidden, ownershipProven: true }),
    })));
  return entries.sort((a, b) => (b.mapped.createdAtMs || 0) - (a.mapped.createdAtMs || 0)).map(({ mapped }) => mapped);
}

/**
 * صفحة واحدة من طلبات الحساب، مرتّبة من الأحدث، بمؤشّر (cursor) للسطر التالي.
 * المؤشّر = { value: "Created at" للسطر الأخير, id: معرّفه }، ويُمرَّر كما هو
 * إلى `startAfter` في الاستعلام، فلا تُقرأ الصفحات السابقة ولا تُحتسب.
 *
 * يحتاج فهرسًا مركّبًا على (Phone ASC, Created at DESC) — مُعرَّف في
 * `firestore.indexes.json`. بدونه يفشل الاستعلام، لا يرجع نتائج ناقصة.
 */
/**
 * صيغ الرقم المحتملة في مستندات `Orders`: المحلي كما هو، ثم الدولي بثلاث
 * كتابات شائعة. الترتيب مهم: المحلي أولًا لأن أغلب الطلبات كُتبت به.
 */
export function phoneVariants(phone, rawPhone = "") {
  const list = [];
  const push = (value) => {
    const clean = String(value ?? "").trim();
    if (clean && !list.includes(clean)) list.push(clean);
  };
  push(phone);
  push(rawPhone);
  const digits = String(phone ?? "").replace(/[^0-9]/g, "");
  if (/^01[0-9]{9}$/.test(digits)) {
    const rest = digits.slice(1);
    push(`+20${rest}`);
    push(`20${rest}`);
    push(`0020${rest}`);
  }
  return list;
}

export async function listAccountOrders(options = {}) {
  try {
    return await listAccountOrdersInner(options);
  } catch (error) {
    // شبكة أمان أخيرة: أي رمي خارج المعالجات الداخلية يرجع نتيجة، لا استثناء.
    const code = error?.code || "UNEXPECTED";
    const detail = describeError(error);
    console.error(JSON.stringify({ event: "ACCOUNT_ORDERS_UNCAUGHT", code, detail }));
    return { orders: [], nextCursor: null, error: code, detail };
  }
}

/**
 * كل طلبات الحساب المعروضة، لا الصفحة الأولى وحدها.
 *
 * `listAccountOrders` صفحتها ١٠ صفوف — صح لصفحة الطلبات اللي فيها «التالي»، لكن
 * صفحة حساب جوجل تعرض قائمة واحدة، فقراءة صفحة واحدة تعني أن أي حساب له أكثر
 * من عشرة طلبات يظهر ناقصًا. هنا نكمل الصفحات بالمؤشّر حتى ينتهي، بسقف صريح
 * (`max`) حتى لا يتحول حساب ضخم لعشرات القراءات في زيارة واحدة.
 *
 * `capped` معناها «فيه طلبات بعد السقف»، مش «وصلنا للسقف»: عشان نفرّق بين
 * حساب عنده ٢٠٠ بالظبط وحساب عنده ٢٠١، بنقرأ صفحة زيادة (حتى `max + pageSize`
 * صف) وبعدها نقصّ عند `max`. صفحة زيادة واحدة على الأكثر، ومؤشّر
 * `listAccountOrders` هو اللي بيقول إن فيه صفوف بعدها.
 */
/**
 * الطلبات المخفية للجلسة الحالية — للقسم اللي بيسمح بالإظهار.
 *
 * بيرجّع **بصمة** لكل صف (`hiddenRef` = نفس HMAC المستخدم في `maskedDisplayId`)
 * مش معرّف المستند: معرّف `Orders` بيحمل رقم الطلب جواه، فتمريره للمتصفح بيكشف
 * الصف اللي العميل طلب يخفيه.
 */
export async function listHiddenOrders({
  phone = "", rawPhone = "", googleSub = "", amountsHidden = false,
  store = serverOrderStore, max = ACCOUNT_ORDERS_LIST_MAX,
} = {}) {
  const rows = [];
  const seen = new Set();
  const push = (row) => {
    if (!row?.id || seen.has(row.id)) return;
    seen.add(row.id);
    rows.push(row);
  };
  if (googleSub) {
    const subRows = await store.query("Orders", {
      filters: [{ field: "accountGoogleSub", op: "EQUAL", value: googleSub }], limit: max + 1,
    }).catch(() => []);
    for (const row of subRows || []) push(row);
  }
  for (const variant of phoneVariants(phone, rawPhone)) {
    const phoneRows = await store.query("Orders", {
      filters: [{ field: "Phone", op: "EQUAL", value: variant }], limit: max + 1,
    }).catch(() => []);
    for (const row of phoneRows || []) push(row);
  }
  const hidden = rows
    .filter((row) => isCustomerVisibleOrder(row))
    .filter((row) => isCustomerHiddenOrder(row.data))
    .slice(0, max);
  const entries = await Promise.all(hidden.map(async (row) => {
    const createdAtMs = parseOrderTime(row.data?.["Created at"]);
    return {
      ref: await maskedDisplayId(row.id),
      createdAtMs,
      createdAtLabel: formatDate(createdAtMs),
      // نفس قاعدة القائمة: تاريخ غير متحقق ⇒ مفيش مبلغ ولا عملة.
      total: amountsHidden ? null : Number(row.data?.Total) || 0,
      currency: amountsHidden ? "" : String(row.data?.Currency || "EGP"),
      amountHidden: amountsHidden,
    };
  }));
  return entries.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
}

/**
 * حلّ `hiddenRef` إلى مستند الطلب — داخل طلبات الجلسة المخفية وحدها.
 * @returns {Promise<{row: object}|null>}
 */
export async function resolveHiddenOrderRef({
  ref, phone = "", rawPhone = "", googleSub = "", store = serverOrderStore,
} = {}) {
  const wanted = String(ref || "");
  if (!wanted) return null;
  const candidates = [];
  const seen = new Set();
  const push = (row) => {
    if (!row?.id || seen.has(row.id)) return;
    seen.add(row.id);
    candidates.push(row);
  };
  if (googleSub) {
    const subRows = await store.query("Orders", {
      filters: [{ field: "accountGoogleSub", op: "EQUAL", value: googleSub }], limit: ACCOUNT_ORDERS_LIST_MAX + 1,
    }).catch(() => []);
    for (const row of subRows || []) push(row);
  }
  for (const variant of phoneVariants(phone, rawPhone)) {
    const phoneRows = await store.query("Orders", {
      filters: [{ field: "Phone", op: "EQUAL", value: variant }], limit: ACCOUNT_ORDERS_LIST_MAX + 1,
    }).catch(() => []);
    for (const row of phoneRows || []) push(row);
  }
  for (const row of candidates) {
    if (!isCustomerHiddenOrder(row.data)) continue;
    if (await maskedDisplayId(row.id) === wanted) return { row };
  }
  return null;
}

export async function listAllAccountOrders({
  phone, rawPhone = "", accountCreatedAt, accountDateMs, amountsHidden = false, now = Date.now(),
  max = ACCOUNT_ORDERS_LIST_MAX, pageSize = ACCOUNT_ORDERS_PAGE_SIZE, store = serverOrderStore,
} = {}) {
  const orders = [];
  const seen = new Set();
  let cursor = null;
  let error = "";
  // نقرأ لـ`max + pageSize` كحد أقصى: صفحة زيادة واحدة تكفي لمعرفة إن فيه
  // طلبات بعد السقف، من غير ما نقرأ حسابًا ضخمًا كله.
  const ceiling = max + Math.max(1, Number(pageSize) || ACCOUNT_ORDERS_PAGE_SIZE);
  const maxPages = Math.ceil(ceiling / Math.max(1, Number(pageSize) || ACCOUNT_ORDERS_PAGE_SIZE)) + 2;
  for (let page = 0; page < maxPages; page++) {
    const result = await listAccountOrders({ phone, rawPhone, accountCreatedAt, accountDateMs, amountsHidden, now, cursor, pageSize, store });
    // خطأ بلا صفوف = لا قائمة أصلًا؛ خطأ مع صفوف = القائمة أولى (نفس سياسة الصفحة).
    if (result.error && result.orders.length === 0) { error = result.error; break; }
    for (const order of result.orders) {
      if (seen.has(order.id)) continue;
      seen.add(order.id);
      orders.push(order);
    }
    if (!result.nextCursor) break;
    cursor = result.nextCursor;
    if (orders.length >= ceiling) break;
  }
  return { orders: orders.slice(0, max), error, capped: orders.length > max };
}

async function listAccountOrdersInner({
  phone, rawPhone = "", accountCreatedAt, accountDateMs, amountsHidden = false, now = Date.now(), cursor = null,
  pageSize = ACCOUNT_ORDERS_PAGE_SIZE, store = serverOrderStore,
} = {}) {
  if (!phone) return { orders: [], nextCursor: null };
  const windowStart = accountOrdersWindowStart(now);
  // تاريخ الحساب: المخزَّن، وإلا أقدم طلب (بلا كتابة). يُمرَّر محسوبًا من الصفحة
  // حتى لا يتكرر الاستعلام نفسه مرتين في تحميل واحد.
  const accountMs = Number.isFinite(accountDateMs)
    ? accountDateMs
    : (await resolveAccountDateMs(phone, { accountCreatedAt, store })).ms;
  const size = Math.min(Math.max(Number(pageSize) || ACCOUNT_ORDERS_PAGE_SIZE, 1), ACCOUNT_ORDERS_MAX_PAGE_SIZE);
  // الاستعلام المرتّب يحتاج فهرسًا مركّبًا (Phone + Created at). إن غاب الفهرس
  // أو رفض Firestore شكل الاستعلام، لا يجوز أن تسقط الصفحة كلها: نعود لقراءة
  // بالهاتف وحدها ونرتّب في الذاكرة. أسوأ حال: صفحة أولى بلا مؤشّر، لا خطأ ٥٠٠.
  // المساواة في Firestore حرفية على النص: «01026628476» لا يساوي «+201026628476».
  // والجلسة تحمل الرقم مُطبَّعًا بينما الطلب يحمل ما كتبه العميل كما هو
  // (checkout/page.js:1268 يكتب formData.phone بلا تطبيع). فرقم بصيغة مختلفة
  // يعني صفر نتائج لا خطأ — أسوأ من الخطأ لأنه يبدو كحساب بلا طلبات.
  const variants = phoneVariants(phone, rawPhone);

  let rows;
  let failure = null;
  let failureDetail = "";
  try {
    for (const variant of variants) {
      rows = await store.query("Orders", {
        filters: [{ field: "Phone", op: "EQUAL", value: variant }],
        orderBy: { field: "Created at", direction: "DESCENDING" },
        limit: size,
        ...(cursor && cursor.value && cursor.id ? { startAfter: { value: cursor.value, id: cursor.id } } : {}),
      });
      // صفحة فارغة على صيغة أولى = غالبًا صيغة مختلفة في المستندات، لا حساب خالٍ.
      if (rows.length) break;
    }
  } catch (error) {
    rows = undefined;
    failure = error?.code || "UNEXPECTED";
    failureDetail = describeError(error);
    console.error(JSON.stringify({ event: "ACCOUNT_ORDERS_ORDERED_QUERY_FAILED", code: failure, detail: failureDetail }));
  }

  if (rows === undefined) {
    // احتياطي واسع: أي فشل في الاستعلام المرتّب (أي رمز) يعود لقراءة بالهاتف
    // وحدها. النسخة الأولى كانت تلتقط أي خطأ أيضًا لكنها **ترمي** إذا فشل
    // الاحتياطي نفسه، فسقطت الصفحة إلى رسالة الخطأ العامة.
    try {
      const collected = [];
      for (const variant of variants) {
        const page = await store.query("Orders", {
          filters: [{ field: "Phone", op: "EQUAL", value: variant }],
          limit: 100,
        });
        collected.push(...page);
      }
      const seen = new Set();
      const ordered = collected
        .filter(isCustomerVisibleOrder)
        .filter((row) => !isCustomerHiddenOrder(row.data))
        .filter((row) => !seen.has(row.id) && seen.add(row.id))
        .map((row) => ({ row, at: parseOrderTime(row.data?.["Created at"]) }))
        .filter((entry) => entry.at !== null && entry.at >= windowStart)
        .sort((a, b) => b.at - a.at);
      const shown = ordered.slice(0, size).map((entry) => entry.row);
      return {
        orders: await Promise.all(shown.map((row) => mapOrderRow(row, accountMs, { amountsHidden }))),
        nextCursor: null, fallback: true, error: failure, detail: failureDetail,
      };
    } catch (error) {
      const code = error?.code || "UNEXPECTED";
      const detail = describeError(error);
      console.error(JSON.stringify({ event: "ACCOUNT_ORDERS_READ_FAILED", ordered: failure, fallback: code, detail }));
      return { orders: [], nextCursor: null, error: code, detail };
    }
  }
  // مسودات السلة تُستبعد قبل العرض: لا سلة متروكة ولا مسودة محوَّلة في حساب العميل.
  // والطلب الأسبق من إنشاء الحساب يظهر معتّمًا (قرار ٢٠٢٦-١٢-٢٧)، مش مخفيًا.
  const mapped = (await Promise.all(rows
    .filter(isCustomerVisibleOrder)
    .filter((row) => !isCustomerHiddenOrder(row.data))
    .map((row) => mapOrderRow(row, accountMs, { amountsHidden }))))
    .filter((row) => row.createdAtMs !== null && row.createdAtMs >= windowStart)
    .sort((a, b) => b.createdAtMs - a.createdAtMs);
  // المؤشّر من آخر سطر **قرأناه** لا آخر سطر عرضناه: الإخفاء يُسقط سطورًا من
  // الصفحة، فلو أخذنا المؤشّر من المعروض لتكرّرت سطور عند الصفحة التالية.
  const lastRead = rows[rows.length - 1];
  const lastReadMs = parseOrderTime(lastRead?.data?.["Created at"]);
  const nextCursor = rows.length === size && lastRead && lastReadMs !== null && lastReadMs > windowStart
    ? { value: String(lastRead.data["Created at"]), id: lastRead.id }
    : null;
  return { orders: mapped, nextCursor };
}
