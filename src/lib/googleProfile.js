// ملف عميل جوجل. التفاصيل في WindAccountGoogle/{sub} (سيرفرية)، وبطاقته في
// الأدمن هي Customers/{email} نفسها التي تتحدث عدّاداتها من طلباته.
import { serverOrderStore } from "@/lib/serverOrderStore";
import { SESSION_COOKIE, sessionIsValid, verifySessionToken } from "@/lib/customerSession";
import { readSession } from "@/lib/otpStore";
import { getCairoTimestamp } from "@/lib/analytics-helpers";

export const GOOGLE_PROFILES = "WindAccountGoogle";
const LIMITS = { firstName: 60, lastName: 60, phone: 11, governorate: 60, city: 60, address: 200, landmark: 120, birthdate: 10, offers: 3 };
const CARD_FIELDS = { firstName: "First Name", lastName: "Last Name", phone: "Phone",
  governorate: "Default Address Province", city: "Default Address City", address: "Default Address Address1" };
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

export function cleanProfile(input) {
  const out = {};
  for (const [field, max] of Object.entries(LIMITS)) {
    out[field] = String(input?.[field] ?? "").trim().slice(0, max);
  }
  if (out.phone && !/^01[0125]\d{8}$/.test(out.phone)) return null;
  return out;
}

async function upsertCard(email, fields, store) {
  if (!CARD_ID.test(email || "")) return;
  const card = await store.get("Customers", email);
  // لا نمسح قيمة موجودة بحقل فارغ.
  const data = Object.fromEntries(Object.entries(CARD_FIELDS)
    .filter(([field]) => fields[field]).map(([field, column]) => [column, fields[field]]));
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
  return rows.sort((a, b) => String(b.data["Created at"]).localeCompare(String(a.data["Created at"])));
}

export async function readProfile(session, { store = serverOrderStore } = {}) {
  const saved = (await store.get(GOOGLE_PROFILES, session.sub))?.data || {};
  const profile = cleanProfile({ ...saved, phone: saved.phone || "" }) || cleanProfile({});
  // لو لسه ما كتبش عنوانه، نأخذه من آخر طلب له.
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
  const current = await store.get(GOOGLE_PROFILES, session.sub);
  await store.commit([{ collection: GOOGLE_PROFILES, id: session.sub,
    ...(current ? { version: current.version, merge: true } : { create: true }),
    data: { ...fields, email: session.email, updatedAt: Date.now() } }]);
  await upsertCard(session.email, fields, store);
}
