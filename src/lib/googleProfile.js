// ملف عميل جوجل. التفاصيل في WindAccountGoogle/{sub} (سيرفرية)، وبطاقته في
// الأدمن هي Customers/{email} نفسها التي تتحدث عدّاداتها من طلباته.
import { serverOrderStore } from "@/lib/serverOrderStore";
import { SESSION_COOKIE, sessionIsValid, verifySessionToken } from "@/lib/customerSession";
import { readSession } from "@/lib/otpStore";
import { getCairoTimestamp, parseDateToMs } from "@/lib/analytics-helpers";
import { isAccountOtpEnabled } from "@/lib/accountFlags";
import { normalizeAccountPhone, ensureCustomerDocument, resolveAccountTarget } from "@/lib/customerAccount";
import { readAccountLink, linkUnavailableError } from "@/lib/accountLink";
import { shippingAddressFields } from "@/lib/addressFields";
import { isCustomerVisibleOrder, readAccountCreatedAtDetailed, resolveAccountDateMs, subOrderDocs } from "@/lib/accountOrders";
import { isCustomerHiddenOrder } from "@/lib/orderHiding";

export const GOOGLE_PROFILES = "WindAccountGoogle";
export const PHONE_PROFILES = "WindAccountPhone";
const LIMITS = { firstName: 60, lastName: 60, phone: 11, governorate: 60, city: 60, address: 200, landmark: 120, birthdate: 10, offers: 3, gender: 10, email: 254 };
// `phone` هنا **مش** عمود الهوية: الرقم اللي العميل بيكتبه بنفسه بيانات تواصل،
// فبيتخزن في `PhoneUnverified`. عمود `Phone` بيفضل للرقم اللي أثبته الشيك آوت
// أو تحقق بكود، فمحدش يقدر يكتب رقم غيره ويترتب على ده حاجة في المطابقة.
const CARD_FIELDS = { firstName: "First Name", lastName: "Last Name", phone: "PhoneUnverified",
  phoneUnverified: "PhoneUnverified",
  governorate: "Default Address Province", city: "Default Address City", address: "Default Address Address1",
  birthdate: "Birthdate" };
const CARD_ID = /^[A-Za-z0-9_.@+-]{3,200}$/;

/** { sub, email, name } لجلسة جوجل صالحة، وإلا null. */
export async function readGoogleSession(request) {
  try {
    const parsed = await verifySessionToken({
      token: request.cookies?.get?.(SESSION_COOKIE)?.value, secret: process.env.ACCOUNT_SESSION_SECRET });
    const record = parsed && await readSession(parsed.sessionId);
    if (!record || !sessionIsValid(record, Date.now()) || !record.data?.googleSub) return null;
    return { sub: record.data.googleSub, email: record.data.email, name: record.data.name };
  } catch {
    return null;
  }
}

/** أي جلسة حساب صالحة: جوجل أو رقم مؤكد بكود واتساب. */
export async function readAccountSession(request) {
  const google = await readGoogleSession(request);
  if (google) return { method: "google", ...google };
  try {
    if (!isAccountOtpEnabled()) return null;
    const parsed = await verifySessionToken({
      token: request.cookies?.get?.(SESSION_COOKIE)?.value, secret: process.env.ACCOUNT_SESSION_SECRET });
    const record = parsed && await readSession(parsed.sessionId);
    if (!record || !sessionIsValid(record, Date.now())) return null;
    // جلسة حساب بكلمة مرور: معرّف الحساب هو اللي بيحدد الملف والطلبات.
    if (record.data?.method === "password" && record.data?.accountId) {
      return {
        method: "password",
        accountId: String(record.data.accountId),
        email: String(record.data.email || "").toLowerCase(),
        phone: String(record.data.phone || ""),
      };
    }
    if (!record.data?.phone) return null;
    // undefined = جلسة قديمة قبل حفظ البريد في الجلسة.
    return { method: "phone", phone: record.data.phone,
      email: record.data.email === undefined ? undefined : String(record.data.email).toLowerCase() };
  } catch {
    return null;
  }
}

/**
 * بطاقة صاحب الرقم في الأدمن. البحث بالرقم المؤكد وحده: الإيميل المكتوب غير
 * مؤكد، فلا يُستخدم للوصول إلى بطاقة موجودة.
 */
async function upsertPhoneCard(phone, fields, store) {
  const target = await resolveAccountTarget({ phone, store });
  if (target.status !== "existing" && target.status !== "new") return;
  let id = target.id;
  if (target.status === "new" && CARD_ID.test(fields.email || "") && !(await store.get("Customers", fields.email))) {
    id = fields.email;
  }
  const card = await store.get("Customers", id);
  const data = cardData(fields);
  data.Phone = phone;
  if (fields.email && !card?.data?.Email) data.Email = fields.email;
  if (!card) {
    await store.commit([{ collection: "Customers", id, create: true, data: {
      "Total Orders": 0, "Total Spent": 0, data_source: "WIND_Phone", last_active: getCairoTimestamp(), ...data } }]);
  } else {
    await store.commit([{ collection: "Customers", id, version: card.version, merge: true, data }]);
  }
}

/**
 * موافقة صريحة فقط: `yes` وحدها تسمح بأي إرسال تسويقي. الفاضي والمجهول وأي قيمة
 * أخرى لا تُرسل لها رسالة ولا تُكتب على البطاقة.
 */
export function whatsappOffersAllowed(value) {
  return value === "yes";
}

/** حقول بطاقة الأدمن: لا نمسح قيمة بفارغ. حقول العروض تُكتب فقط عند قرار صريح. */
function cardData(fields) {
  const data = Object.fromEntries(Object.entries(CARD_FIELDS)
    .filter(([field]) => fields[field]).map(([field, column]) => [column, fields[field]]));
  // نفس زوج حقول الشحنة اللي الشيك أوت بيكتبه، عشان بوسطة يقرا من الحساب
  // نفس اللي بيقراه من الطلب. القيم الفاضية ما بتتكتبش.
  for (const [column, value] of Object.entries(shippingAddressFields(fields))) {
    if (value) data[column] = value;
  }
  // فاضي/غائب = لا نكتب شيئًا، والبطاقة تفضل «—». «no» تُكتب فقط عند رفض صريح.
  if (fields.offers === "yes" || fields.offers === "no") data["WhatsApp Offers"] = fields.offers;
  return data;
}

export function cleanProfile(input) {
  const out = {};
  for (const [field, max] of Object.entries(LIMITS)) {
    out[field] = String(input?.[field] ?? "").trim().slice(0, max);
  }
  if (out.phone && !/^01[0125]\d{8}$/.test(out.phone)) return null;
  out.email = out.email.toLowerCase();
  if (out.email && !/^[A-Za-z0-9_.+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(out.email)) return null;
  return out;
}

async function upsertCard(email, fields, store) {
  if (!CARD_ID.test(email || "")) return;
  const card = await store.get("Customers", email);
  // لا نمسح قيمة موجودة بحقل فارغ.
  const data = cardData(fields);
  if (!card) {
    await store.commit([{ collection: "Customers", id: email, create: true, data: {
      Email: email, "Total Orders": 0, "Total Spent": 0, data_source: "WIND_Google",
      last_active: getCairoTimestamp(), ...data } }]);
  } else if (Object.keys(data).length) {
    await store.commit([{ collection: "Customers", id: email, version: card.version, merge: true, data }]);
  }
}

/** عند كل دخول: ينشئ الملف والبطاقة لو غير موجودين. يرجع { created } للإشعار مرة واحدة. */
export async function ensureGoogleCustomer({ sub, email, name }, { store = serverOrderStore, source = "google" } = {}) {
  const [firstName = "", ...rest] = String(name || "").split(" ");
  if (!(await store.get(GOOGLE_PROFILES, sub))) {
    await store.commit([{ collection: GOOGLE_PROFILES, id: sub, create: true,
      data: { email, firstName, lastName: rest.join(" "), createdAt: Date.now() } }]);
  }
  if (!CARD_ID.test(email || "")) return { created: false };
  // البطاقة الجديدة بمصدرها، والقديمة يُملأ مصدرها فقط إن غاب ولا يُستبدل.
  const result = await ensureCustomerDocument({
    email, profile: { firstName, lastName: rest.join(" ") }, source, store,
    // بطاقة جوجل تفضل معروفة كمصدرها في الأدمن، مش WIND_Web.
    dataSource: "WIND_Google",
    // أول دخول بجوجل يختم تاريخ إنشاء الحساب مرة واحدة. بدونه تفضل مبالغ
    // الحساب مخفية («—») لأن تاريخ الحساب غير متحقق، وهو نفسه الحارس الذي
    // يمنع رقمًا مُعاد تدويره من رؤية تاريخ غيره.
    stampAccountCreatedAt: true,
  });
  return { created: result?.created === true };
}

/** طلبات الحساب، الأحدث أولًا. */
export async function listGoogleOrders(sub, { store = serverOrderStore } = {}) {
  const rows = await store.query("Orders", { filters: [{ field: "accountGoogleSub", op: "EQUAL", value: sub }], limit: 100 });
  // سلة متروكة أو مسودة مش طلب: تُستبعد من قائمة العميل ومن أي مصدر تعبئة عنوان.
  // والطلب المخفي عند العميل يُستبعد كذلك — ده المسار الخام لحساب جوجل قبل الربط،
  // فلو ما اتفلترش هنا الإخفاء يتخطّى من الباب ده.
  const orders = rows.filter(isCustomerVisibleOrder).filter((row) => !isCustomerHiddenOrder(row.data));
  // الترتيب بالوقت المفهوم لا بمقارنة نصية: الطلبات القديمة بصيغة en-US
  // والجديدة ISO، فالمقارنة النصية تضع طلبًا قديمًا في مكان «آخر طلب».
  return orders.sort((a, b) => {
    const ta = parseDateToMs(a.data?.["Created at"]);
    const tb = parseDateToMs(b.data?.["Created at"]);
    if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return tb - ta;
    if (Number.isFinite(ta) !== Number.isFinite(tb)) return Number.isFinite(ta) ? -1 : 1;
    return String(b.data?.["Created at"] ?? "").localeCompare(String(a.data?.["Created at"] ?? ""));
  });
}

/**
 * ملف العرض بعد تطبيق الربط: الربط يُقرأ من السيرفر في كل طلب، وملف جوجل هو
 * ملف العرض حين يوجد ربط — أيهما كانت الجلسة.
 */
export async function readProfile(session, { store = serverOrderStore } = {}) {
  const byPhone = session.method === "phone";
  const link = await readAccountLink(
    byPhone ? { phone: session.phone } : { googleSub: session.sub }, { store });
  // تعذّرت قراءة الربط: ما نعرضش ملفًا ممكن يكون ملف الطرف الغلط.
  if (link.status === "unavailable") throw linkUnavailableError(link.detail);
  // حساب رقم غير مربوط: لا نقرأ طلبات قديمة هنا (لها قواعد إخفاء خاصة بها).
  if (!link.googleSub) {
    const saved = (await store.get(PHONE_PROFILES, session.phone))?.data || {};
    const profile = cleanProfile(saved) || cleanProfile({});
    // بيانات محفوظة ببريد آخر قد تخص صاحب الرقم السابق: لا تُعرض ولا تُملأ.
    //
    // المقارنة بـ`saved.email` (البريد المكتوب مع الملف) مش `ownerEmail`:
    // `ownerEmail` بيتكتب فوقه **عند كل تحقق ناجح**، فهو بيوصف مين أكّد الرقم
    // آخر مرة — يعني المالك الجديد بعد إعادة التدوير. لو اتقارن بيه، بوابة
    // حماية بيانات المالك القديم ما كانتش هتشتغل أبدًا. `saved.email` هو
    // البريد اللي اتكتب مع البيانات نفسها، فبيفضل شاهدًا على صاحبها.
    const owner = String(saved.email || "").toLowerCase();
    if (session.email !== undefined && owner && owner !== session.email) {
      return { ...cleanProfile({}), phone: session.phone };
    }
    return { ...profile, phone: session.phone };
  }
  const saved = (await store.get(GOOGLE_PROFILES, link.googleSub))?.data || {};
  const profile = cleanProfile(saved) || cleanProfile({});
  // لو لم يكتب عنوانه بعد، نأخذه من آخر طلب **صالح للعرض وغير معتّم**.
  // الأساس هو تاريخ حساب الهاتف المرتبط: غيابه أو تعارضه = مفيش تعبئة إطلاقًا
  // (fail closed)، والطلب المعتّم أو السلة المتروكة أو المسودة مش مصدر.
  if (!profile.address) {
    // مربوط: الأساس تاريخ حساب الهاتف، والطلب لازم يكون غير معتّم. غياب
    // التاريخ أو تعارضه = مفيش تعبئة (fail closed).
    // غير مربوط: مفيش تاريخ حساب جوجل أصلًا (قرار: سلوكه الحالي ما يتغيرش)،
    // فالمصدر آخر طلب صالح للعرض لنفس الـsub — بلا أي طلب معتّم.
    let last = null;
    if (link.phone) {
      const dateRead = await readAccountCreatedAtDetailed(link.phone, { store });
      const accountMs = dateRead?.state === "ok"
        ? (await resolveAccountDateMs(link.phone, { accountCreatedAt: dateRead.value, store })).ms
        : null;
      if (Number.isFinite(accountMs)) {
        last = (await subOrderDocs(link.googleSub, { accountDateMs: accountMs, store }))
          .find((doc) => !doc.masked && doc.data)?.data || null;
      }
    } else {
      last = (await listGoogleOrders(link.googleSub, { store }))[0]?.data || null;
    }
    if (last) {
      profile.phone ||= last.Phone || "";
      profile.governorate = last["Shipping Province"] || "";
      profile.city = last["Shipping City"] || "";
      profile.address = last["Shipping Address1"] || "";
    }
  }
  return { ...profile, email: session.email || String(saved.email || "") };
}

export async function saveProfile(session, fields, { store = serverOrderStore } = {}) {
  const byPhone = session.method === "phone";
  const link = await readAccountLink(
    byPhone ? { phone: session.phone } : { googleSub: session.sub }, { store });
  // قراءة الربط فشلت: الحفظ يتوقف بخطأ صريح. لو كمّلنا، الحساب المربوط كان
  // هيحفظ في ملف الهاتف (ملف مش ملفه) ويضيع تعديله من ملف جوجل اللي بيقرأه.
  if (link.status === "unavailable") throw linkUnavailableError(link.detail);
  if (link.googleSub) {
    // حساب مربوط: الكتابة في ملف جوجل، وبطاقة الأدمن هي بطاقة الإيميل — بلا
    // مسح عدّادات ولا حذف بطاقة الرقم.
    const current = await store.get(GOOGLE_PROFILES, link.googleSub);
    const email = String(current?.data?.email || session.email || "");
    const data = { ...fields, ...(email ? { email } : {}),
      ...(link.phone ? { verifiedPhone: link.phone } : {}) };
    await store.commit([{ collection: GOOGLE_PROFILES, id: link.googleSub,
      ...(current ? { version: current.version, merge: true } : { create: true }),
      data: { ...data, updatedAt: Date.now() } }]);
    if (email) {
      // الرقم المؤكد وحده بيوصل لعمود الهوية `Phone`؛ أي رقم مكتوب بلا تحقق
      // بيفضل `PhoneUnverified` (بيانات تواصل) حتى لو شكله صحيح.
      const verified = link.phone ? normalizeAccountPhone(link.phone) : "";
      const typed = normalizeAccountPhone(data.phone);
      const cardFields = verified && typed === verified
        ? data
        : { ...data, phone: "", phoneUnverified: data.phone || "" };
      await upsertCard(email, cardFields, store);
    }
    return;
  }
  const collection = PHONE_PROFILES;
  const id = session.phone;
  // المؤكَّد يأتي من الجلسة لا من الفورم: رقم حساب الرقم.
  const data = { ...fields, phone: session.phone };
  const current = await store.get(collection, id);
  await store.commit([{ collection, id,
    ...(current ? { version: current.version, merge: true } : { create: true }),
    data: { ...data, updatedAt: Date.now() } }]);
  await upsertPhoneCard(session.phone, data, store);
}
