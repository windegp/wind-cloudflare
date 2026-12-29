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
import { parseOrderTime } from "@/lib/accountOrders";
import { normalizeCustomerSource } from "@/lib/customerSource";

export const CUSTOMERS_COLLECTION = "Customers";

/** الحقول الأربعة الوحيدة اللي الحساب بيضيفها. */
export const ACCOUNT_FIELDS = Object.freeze([
  "accountCreatedAt",
  "accountPhone",
  "accountEmail",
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

/** هوية البريد المكتوبة على مستند عميل: `accountEmail` أولًا ثم `Email`. */
export function documentEmailIdentity(data) {
  const raw = String(data?.accountEmail || data?.Email || "").trim().toLowerCase();
  return /^[A-Za-z0-9_.@+-]{3,254}$/.test(raw) && raw.includes("@") ? raw : "";
}

/**
 * هل المستند ده بيت بتاع بريد تاني؟ الهاتف مفتاح ضعيف: أي حد بيكتب رقم حد
 * تاني في ملفه. فالمطابقة بالهاتف ما تنفعش تودّي على مستند مملوك لبريد مختلف.
 */
export function documentOwnedByOtherEmail(data, emailKeyValue) {
  const owner = documentEmailIdentity(data);
  const key = String(emailKeyValue || "").trim().toLowerCase();
  return Boolean(owner) && Boolean(key) && owner !== key;
}

/**
 * كل مستندات العملاء اللي ممكن تكون لنفس الشخص، بالبيانات مش بالمعرّفات
 * (القرار محتاج يشوف بريد كل مستند).
 */
export async function findCustomerDocumentRows({
  phone, email, rawPhone, store = serverOrderStore,
} = {}) {
  const rows = new Map();
  const normalizedPhone = normalizeAccountPhone(phone || rawPhone);
  const key = emailKey(email);
  const add = (id, data) => { if (id && !rows.has(id)) rows.set(id, { id, data: data || {} }); };

  if (key) {
    const byEmail = await store.get(CUSTOMERS_COLLECTION, key).catch(() => null);
    if (byEmail) add(key, byEmail.data);
  }
  if (normalizedPhone) {
    const byPhoneId = await store.get(CUSTOMERS_COLLECTION, normalizedPhone).catch(() => null);
    if (byPhoneId) add(normalizedPhone, byPhoneId.data);
    const variants = new Set([normalizedPhone]);
    const raw = digitsOnly(rawPhone || "");
    if (raw) variants.add(raw);
    for (const value of variants) {
      const found = await store
        .query(CUSTOMERS_COLLECTION, {
          filters: [{ field: "Phone", op: "EQUAL", value }],
          limit: 5,
        })
        .catch(() => []);
      for (const row of found) add(row?.id, row?.data);
    }
  }
  return [...rows.values()];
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
  const rows = await findCustomerDocumentRows({ phone: normalizedPhone, email: key, rawPhone, store });

  // القاعدة: مطابقة الهاتف ما تودّيش على مستند مملوك لبريد مختلف.
  // المستند المملوك لبريد تاني بيُستبعد من الاختيار، والبريد الجديد بياخد
  // مستنده المستقل. ده اللي بيمنع حد يكتب رقم غيره ويترتب على ده حاجة.
  const foreign = key ? rows.filter((row) => documentOwnedByOtherEmail(row.data, key)) : [];
  const usable = key ? rows.filter((row) => !documentOwnedByOtherEmail(row.data, key)) : rows;

  if (usable.length === 1) return { status: "existing", id: usable[0].id };
  if (usable.length > 1) return { status: "ambiguous", ids: usable.map((row) => row.id) };
  if (foreign.length) {
    // فورك آمن: بريد جديد برقم مسجّل على بريد تاني — مستند منفصل، وبننسجل
    // الحالة (بلا بيانات شخصية) عشان تبان لو احتاجت مراجعة.
    console.log(JSON.stringify({
      event: "account_target_forked",
      reason: "phone_belongs_to_other_email",
      kept: foreign.map((row) => row.id).length,
    }));
    return { status: "new", id: key || normalizedPhone, forkedFrom: foreign.map((row) => row.id) };
  }
  return { status: "new", id: key || normalizedPhone };
}

/**
 * مستند `Customers` عند التسجيل — بنفس شكل اللي الشيك أوت بيكتبه
 * (`src/lib/checkoutCustomerEffects.js:34-40`)، عشان قائمة عملاء الأدمن
 * والعدّادات وربط الطلبات تشوف العميل من أول لحظة.
 *
 * القواعد:
 *   - المعرّف = البريد المطبَّع (نفس مفتاح الشيك أوت: `Email: customerId`).
 *   - **ما بيكتبش أي عدّاد**: لا `Total Orders` ولا `Total Spent` ولا `status`
 *     ولا `segments` — العدّادات بتتكتب من مسار الطلب وحده.
 *   - لو المستند موجود: بيكمّل الحقول الفاضية بس، وبلا أي مسّ لبيانات الطلبات.
 *   - idempotent: التسجيل المتكرر ما بيعملش مستند تاني ولا بيصفّر حاجة.
 */
export async function ensureCustomerDocument({
  email, phone = "", profile = {}, source, now = Date.now(), store = serverOrderStore,
  // مستند موجود بالفعل لصاحب الحساب (مفتاح رقم مثلًا، أو عنوان قديم بعد تغيير
  // البريد): بنكتب فيه هو، وما بنعملش مستند تاني بنفس الشخص.
  documentId = "",
  dataSource = "WIND_Web",
  // جوجل وحده: يختم `accountCreatedAt` عند أول دخول ناجح إن كان غايبًا.
  // القرار (٢٠٢٦-١٢-٢٩): جوجل متحقق من البريد، فتاريخ أول دخول بيه تاريخ
  // موثوق؛ ومن غيره تفضل مبالغ الحساب مخفية للأبد.
  stampAccountCreatedAt = false,
} = {}) {
  const explicitId = String(documentId || "").trim();
  const id = explicitId || emailKey(email);
  if (!id) return { ok: false, reason: "invalid_email" };
  const iso = new Date(now).toISOString();
  const normalizedPhone = normalizeAccountPhone(phone) || "";
  const first = String(profile?.firstName || "").trim();
  const last = String(profile?.lastName || "").trim();
  const contact = {
    "First Name": first,
    "Last Name": last,
    "Default Address Address1": String(profile?.address || "").trim(),
    "Default Address City": String(profile?.city || "").trim(),
    "Default Address Province": String(profile?.governorate || "").trim(),
  };

  const existing = await store.get(CUSTOMERS_COLLECTION, id).catch(() => null);
  if (existing) {
    const data = existing.data || {};
    // الحقول الفاضية بس — والعدّادات والحالة خارج القائمة تمامًا.
    const fill = {};
    for (const [field, value] of Object.entries(contact)) {
      if (value && !String(data[field] || "").trim()) fill[field] = value;
    }
    if (normalizedPhone && !String(data.Phone || "").trim()) fill.Phone = normalizedPhone;
    if (!String(data.accountEmail || "").trim()) fill.accountEmail = id;
    // المصدر الأول يثبت ولا يُستبدل: يُملأ فقط إن غاب عن مستند قديم.
    if (source && !String(data.signup_source || "").trim()) {
      fill.signup_source = normalizeCustomerSource(source);
    }
    // الختم مرة واحدة: تاريخ موجود ما بيتغيّرش أبدًا، ولا يُحرَّك للخلف.
    // `fill` بيتحسب قبل الختم، فلو الختم هو الحاجة الوحيدة اللي هتتكتب
    // (`fill` فاضي) لازم نكتبها بدل ما نرجع من غير كتابة.
    if (stampAccountCreatedAt && !String(data.accountCreatedAt || "").trim()) {
      fill.accountCreatedAt = iso;
    }
    if (!Object.keys(fill).length) return { ok: true, id, created: false };
    await store.commit([{ collection: CUSTOMERS_COLLECTION, id, version: existing.version, merge: true, data: fill }]);
    return { ok: true, id, created: false, stamped: Boolean(fill.accountCreatedAt) };
  }

  const data = {
    ...contact,
    Email: id,
    ...(normalizedPhone ? { Phone: normalizedPhone } : {}),
    data_source: dataSource,
    signup_source: normalizeCustomerSource(source),
    // نفس حقول الحساب اللي بيكتبها `attachAccountFields`.
    accountCreatedAt: iso,
    accountPhone: normalizedPhone,
    accountEmail: id,
    lastLoginAt: iso,
    // القائمة بتترتب بـ`last_active` — من غيره المستند بيقع في آخر القائمة.
    last_active: iso,
  };
  try {
    await store.commit([{ collection: CUSTOMERS_COLLECTION, id, create: true, data }]);
  } catch (error) {
    // سبقنا أحد لنفس المفتاح: المستند موجود بالفعل، مش خطأ يستاهل يفشّل الدخول.
    if (error?.code === "ORDER_WRITE_CONFLICT" || error?.message === "already_exists") {
      return { ok: false, id, created: false, reason: "conflict" };
    }
    throw error;
  }
  return { ok: true, id, created: true };
}

/**
 * يختم `accountCreatedAt` عند تسجيل دخول ناجح بـOTP — مرة واحدة، ولا يحرّكه بعدها.
 *
 * القاعدة: التاريخ المخزَّن نهائي. إن وُجد تاريخ على مستند العميل فلا كتابة
 * ولا قراءة لسجل الطلبات إطلاقًا. وإن غاب، يُكتب **لحظة الدخول** فقط، ولا
 * يُشتق من أقدم طلب أبدًا: اشتقاقه من الطلبات يجعل كل طلب قديم «بعد تاريخ
 * الحساب» فتنكشف طلبات لا نعرف أنها له — وهو عكس قاعدة الإخفاء.
 *
 * لماذا هنا: `attachAccountFields` كان يُنادى من `/api/account/register` وحده
 * (‏`register/route.js:64`)، ولا شيء في الواجهة ينادي ذلك المسار — تسجيل الدخول
 * يجري عبر `otp/request` + `otp/verify`، و`verify` كان يكتب الجلسة فقط.
 *
 * ولا ننشئ مستند عميل عند الدخول، ولا ندمج مستندين، وفشل الختم لا يفشل الدخول.
 */
export async function stampAccountLogin({ phone, email = "", now = Date.now(), store = serverOrderStore } = {}) {
  const normalizedPhone = normalizeAccountPhone(phone);
  if (!normalizedPhone) return { stamped: false, reason: "invalid_phone" };

  // المسار السريع: مستند مفتاحه الهاتف.
  const direct = await store.get(CUSTOMERS_COLLECTION, normalizedPhone).catch(() => null);
  const directMs = parseOrderTime(direct?.data?.accountCreatedAt);
  // التاريخ المخزَّن لا يُحرَّك للخلف أبدًا: تحريكه إلى أقدم طلب يُلغي الإخفاء
  // كله (كل الطلبات تصبح «بعد تاريخ الحساب»). الختم يكتب الآن فقط حين لا يوجد
  // تاريخ، ولا يقرأ أقدم طلب إطلاقًا.
  if (directMs !== null) return { stamped: false, reason: "already_set" };

  const target = await resolveAccountTarget({ phone: normalizedPhone, email: "", store });
  if (target.status === "ambiguous") return { stamped: false, reason: "ambiguous_customer_documents" };
  if (target.status === "invalid") return { stamped: false, reason: "invalid_phone" };
  if (target.status === "new") return { stamped: false, reason: "no_customer_document" };

  // مستند موجود بمفتاح آخر (إيميل): التاريخ المخزَّن عليه نهائي كذلك.
  if (target.id !== normalizedPhone) {
    const doc = await store.get(CUSTOMERS_COLLECTION, target.id).catch(() => null);
    if (parseOrderTime(doc?.data?.accountCreatedAt) !== null) {
      return { stamped: false, reason: "already_set" };
    }
  }

  // بلا تاريخ: لحظة الدخول فقط، بلا أي قراءة لسجل الطلبات.
  await attachAccountFields({
    id: target.id,
    phone: normalizedPhone,
    email,
    now,
    accountCreatedAtMs: now,
    store,
  });
  return { stamped: true, id: target.id, accountCreatedAtMs: now };
}

/**
 * كتابة الحقول الأربعة على المستند (merge). المستند الجديد بيتعمل
 * بمفتاح الحساب، وباقي حقول العميل بتتكمل زي ما هي من الـcheckout.
 */
export async function attachAccountFields({
  id,
  phone,
  email = "",
  marketingOptIn,
  now = Date.now(),
  accountCreatedAtMs = null,
  store = serverOrderStore,
} = {}) {
  if (!id) return false;
  const existing = await store.get(CUSTOMERS_COLLECTION, id).catch(() => null);
  const iso = new Date(now).toISOString();
  const data = {
    // التاريخ المخزَّن لا يُكتب فوقه أبدًا؛ ولا كتابة بلا تاريخ مقصود.
    accountCreatedAt: existing?.data?.accountCreatedAt
      || new Date(accountCreatedAtMs ?? now).toISOString(),
    accountPhone: normalizeAccountPhone(phone) || existing?.data?.accountPhone || "",
    // البريد اللي اتكتب في نفس الفورم مع الرقم: بيان من العميل، مش إثبات.
    // إيميل جوجل بيوصل هنا كمان لما يكون هو اللي أثبته.
    accountEmail: emailKey(email) || existing?.data?.accountEmail || "",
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
