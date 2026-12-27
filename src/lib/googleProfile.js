// ملف عميل جوجل. التفاصيل في WindAccountGoogle/{sub} (سيرفرية)، وبطاقته في
// الأدمن هي Customers/{email} نفسها التي تتحدث عدّاداتها من طلباته.
import { serverOrderStore } from "@/lib/serverOrderStore";
import { SESSION_COOKIE, sessionIsValid, verifySessionToken } from "@/lib/customerSession";
import { readSession } from "@/lib/otpStore";
import { getCairoTimestamp, parseDateToMs } from "@/lib/analytics-helpers";
import { isAccountOtpEnabled } from "@/lib/accountFlags";
import { resolveAccountTarget } from "@/lib/customerAccount";

export const GOOGLE_PROFILES = "WindAccountGoogle";
export const PHONE_PROFILES = "WindAccountPhone";
const LIMITS = { firstName: 60, lastName: 60, phone: 11, governorate: 60, city: 60, address: 200, landmark: 120, birthdate: 10, offers: 3, email: 254 };
const CARD_FIELDS = { firstName: "First Name", lastName: "Last Name", phone: "Phone",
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
    if (!record || !sessionIsValid(record, Date.now()) || !record.data?.phone) return null;
    return { method: "phone", phone: record.data.phone };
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

/** عند كل دخول: ينشئ الملف والبطاقة لو غير موجودين. */
export async function ensureGoogleCustomer({ sub, email, name }, { store = serverOrderStore } = {}) {
  const [firstName = "", ...rest] = String(name || "").split(" ");
  if (!(await store.get(GOOGLE_PROFILES, sub))) {
    await store.commit([{ collection: GOOGLE_PROFILES, id: sub, create: true,
      data: { email, firstName, lastName: rest.join(" "), createdAt: Date.now() } }]);
  }
  // اسم جوجل للبطاقة الجديدة فقط: لا يكتب فوق اسم جاء من طلب أو من الفورم.
  if (CARD_ID.test(email || "") && !(await store.get("Customers", email))) {
    await upsertCard(email, { firstName, lastName: rest.join(" ") }, store);
  }
}

/** طلبات الحساب، الأحدث أولًا. */
export async function listGoogleOrders(sub, { store = serverOrderStore } = {}) {
  const rows = await store.query("Orders", { filters: [{ field: "accountGoogleSub", op: "EQUAL", value: sub }], limit: 100 });
  // الترتيب بالوقت المفهوم لا بمقارنة نصية: الطلبات القديمة بصيغة en-US
  // والجديدة ISO، فالمقارنة النصية تضع طلبًا قديمًا في مكان «آخر طلب».
  return rows.sort((a, b) => {
    const ta = parseDateToMs(a.data?.["Created at"]);
    const tb = parseDateToMs(b.data?.["Created at"]);
    if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return tb - ta;
    if (Number.isFinite(ta) !== Number.isFinite(tb)) return Number.isFinite(ta) ? -1 : 1;
    return String(b.data?.["Created at"] ?? "").localeCompare(String(a.data?.["Created at"] ?? ""));
  });
}

export async function readProfile(session, { store = serverOrderStore } = {}) {
  const byPhone = session.method === "phone";
  const saved = (await store.get(byPhone ? PHONE_PROFILES : GOOGLE_PROFILES, byPhone ? session.phone : session.sub))?.data || {};
  const profile = cleanProfile(saved) || cleanProfile({});
  // حساب الرقم: لا نقرأ طلبات قديمة هنا (لها قواعد إخفاء خاصة بها).
  if (byPhone) return { ...profile, phone: session.phone };
  // لو لم يكتب عنوانه بعد، نأخذه من آخر طلب له.
  if (!profile.address) {
    const last = (await listGoogleOrders(session.sub, { store }))[0]?.data;
    if (last) {
      profile.phone ||= last.Phone || "";
      profile.governorate = last["Shipping Province"] || "";
      profile.city = last["Shipping City"] || "";
      profile.address = last["Shipping Address1"] || "";
    }
  }
  return { ...profile, email: session.email };
}

export async function saveProfile(session, fields, { store = serverOrderStore } = {}) {
  const byPhone = session.method === "phone";
  const collection = byPhone ? PHONE_PROFILES : GOOGLE_PROFILES;
  const id = byPhone ? session.phone : session.sub;
  // المؤكَّد يأتي من الجلسة لا من الفورم: رقم حساب الرقم، وإيميل حساب جوجل.
  const data = byPhone ? { ...fields, phone: session.phone } : { ...fields, email: session.email };
  const current = await store.get(collection, id);
  await store.commit([{ collection, id,
    ...(current ? { version: current.version, merge: true } : { create: true }),
    data: { ...data, updatedAt: Date.now() } }]);
  if (byPhone) await upsertPhoneCard(session.phone, data, store);
  else await upsertCard(session.email, data, store);
}
