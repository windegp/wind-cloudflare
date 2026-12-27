// ربط حساب Google بحساب الهاتف: إثبات الطرفين فقط، وكتابة ذرّية واحدة.
//
// التخزين: WindAccountGoogle/{sub}.verifiedPhone و WindAccountPhone/{phone}.googleSub،
// والاثنان في commit واحد بشرط نسخة على كل مستند. طلبان متزامنان لرقم واحد:
// واحد يفوز، والثاني يقرأ الربط القائم ويرفض — لا ربط مزدوج.
import { serverOrderStore } from "@/lib/serverOrderStore";
import { ACCOUNT_ORDERS_LIST_MAX, describeError, listAllAccountOrders, readAccountCreatedAtDetailed, resolveAccountDateMs, subOrderRows } from "@/lib/accountOrders";

export const GOOGLE_PROFILES = "WindAccountGoogle";
export const PHONE_PROFILES = "WindAccountPhone";

/** أخطاء الربط التي تُعرض للعميل برسالة واضحة. */
export const LINK_ERROR = {
  PHONE_TAKEN: "phone_taken",
  GOOGLE_TAKEN: "google_taken",
  CONFLICT: "link_conflict",
  INVALID: "invalid_link",
  // الأرقام اللي شافها العميل اتغيرت قبل التأكيد: مراجعة جديدة، وبلا كتابة.
  REVIEW_CHANGED: "review_changed",
  // تعذّرت قراءة الطلبات: مفيش مراجعة على بيانات ناقصة، ومفيش ربط.
  ORDERS_UNAVAILABLE: "orders_unavailable",
  // تعذّرت قراءة حالة الربط نفسها: مش معناها «غير مربوط».
  UNAVAILABLE: "link_unavailable",
};

/** خطأ صريح لمسار الكتابة: فشل قراءة الربط يوقف الحفظ، ولا يحفظ في ملف الهاتف. */
export function linkUnavailableError(detail = "") {
  return Object.assign(new Error("link_unavailable"), { code: LINK_ERROR.UNAVAILABLE, detail });
}

const SUB = /^\d{5,64}$/;
const PHONE = /^01[0125]\d{8}$/;
export const validSub = (value) => (typeof value === "string" && SUB.test(value) ? value : "");
export const validPhone = (value) => (typeof value === "string" && PHONE.test(value) ? value : "");

/**
 * الربط المقروء من السيرفر لكل جلسة — لا من المتصفح.
 *
 * `status` بيفرّق بين تلات حالات، والفرق بينهم جوهري:
 *   linked      طرف مربوط بالطرف التاني
 *   unlinked    قراءة ناجحة، ومفيش ربط — ده الوحيد اللي يتقال عليه «غير مربوط»
 *   unavailable تعذّرت القراءة (شبكة/صلاحية/خطأ مخزن) — مجهولة، مش «غير مربوط»
 * قبل كده كان أي خطأ بيتبلع ويرجع linked: false، فالعميل المربوط يشوف نفسه
 * غير مربوط، والكتابة تحفظ في ملف الهاتف بدل ملف جوجل — وده اللي بنوقفه هنا.
 */
export async function readAccountLink(identity = {}, { store = serverOrderStore } = {}) {
  const googleSub = validSub(identity.googleSub);
  const phone = validPhone(identity.phone);
  try {
    if (googleSub) {
      const doc = await store.get(GOOGLE_PROFILES, googleSub);
      const linkedPhone = validPhone(doc?.data?.verifiedPhone);
      if (linkedPhone) {
        // الربط لازم يكون متطابق من الطرفين: ملف الرقم لازم يشاور على نفس الـsub.
        const phoneDoc = await store.get(PHONE_PROFILES, linkedPhone);
        if (validSub(phoneDoc?.data?.googleSub) !== googleSub) {
          return { googleSub, phone: linkedPhone, linked: false, status: "unavailable", error: "link_mismatch", detail: "" };
        }
      }
      return { googleSub, phone: linkedPhone || null, linked: Boolean(linkedPhone), status: linkedPhone ? "linked" : "unlinked" };
    }
    if (phone) {
      const doc = await store.get(PHONE_PROFILES, phone);
      const linkedSub = validSub(doc?.data?.googleSub);
      if (linkedSub) {
        // نفس القاعدة من الناحية التانية: ملف جوجل لازم يشاور على نفس الرقم.
        const googleDoc = await store.get(GOOGLE_PROFILES, linkedSub);
        if (validPhone(googleDoc?.data?.verifiedPhone) !== phone) {
          return { googleSub: linkedSub, phone, linked: false, status: "unavailable", error: "link_mismatch", detail: "" };
        }
      }
      return { googleSub: linkedSub || null, phone, linked: Boolean(linkedSub), status: linkedSub ? "linked" : "unlinked" };
    }
    return { googleSub: null, phone: null, linked: false, status: "unlinked" };
  } catch (error) {
    return {
      googleSub: googleSub || null,
      phone: phone || null,
      linked: false,
      status: "unavailable",
      error: error?.code || "UNEXPECTED",
      detail: describeError(error),
    };
  }
}

/**
 * بصمة أرقام المراجعة: نفس مجموعة المعرّفات ⇒ نفس البصمة، وأي طلب يدخل أو
 * يخرج منها يغيّرها. تُرسل مع التأكيد، فلو تغيّرت الأرقام بين الشاشة والتأكيد
 * السيرفر يرجّع مراجعة جديدة بدل ما ينفّذ على أرقام قديمة. (FNV-1a — للكشف
 * عن التغيّر، مش للتوقيع.)
 */
export function reviewFingerprint(groups = []) {
  const ids = [...new Set(groups.flatMap((group) => [...group]))].sort();
  let hash = 0x811c9dc5;
  for (const char of ids.join("|")) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${ids.length}-${hash.toString(36)}`;
}

/** حقول ملف الهاتف التي تُنقل إلى ملف جوجل عند الربط: غير الفارغة فقط. */
// الإيميل ليس منها: إيميل جوجل مؤكد وهو معرّف بطاقة الأدمن، وإيميل حساب الرقم
// مكتوب بلا تأكيد — لا يجوز أن يحلّ محلّه عند الربط.
const MERGE_FIELDS = ["firstName", "lastName", "governorate", "city", "address", "landmark", "birthdate", "offers"];

function mergeProfile(googleData = {}, phoneData = {}) {
  const merged = {};
  const googleNewer = Number(googleData.updatedAt || 0) >= Number(phoneData.updatedAt || 0);
  for (const field of MERGE_FIELDS) {
    const googleValue = String(googleData[field] || "").trim();
    const phoneValue = String(phoneData[field] || "").trim();
    if (!phoneValue) continue;
    // الأحدث يفوز؛ ولو تعادلا يبقى ما في ملف جوجل.
    if (!googleValue || (!googleNewer && phoneValue)) merged[field] = phoneValue;
  }
  return merged;
}

/**
 * شاشة المراجعة قبل الربط: الأرقام التي ستظهر فعلًا بعد الربط، لا أرقامًا خام.
 *
 * جانب الرقم يُقرأ بـ`listAllAccountOrders` — نفس دالة قائمة الهاتف بالحرف —
 * فالصفوف المعتّمة (الأقدم من إنشاء الحساب) محسوبة داخل الرقم، ومطابقة القائمة
 * مضمونة بالبناء لا بالحساب. وجانب جوجل يُقرأ بـ`subOrderRows`، وصفوفه الأقدم
 * من إنشاء الحساب تظهر معتّمة كذلك. والتكرار يُحسب بالمعرّف لأن نفس المستند قد
 * يحمل الـsub والرقم معًا.
 */
export async function linkReview({ phone, rawPhone = "", googleSub, store = serverOrderStore, now = Date.now() } = {}) {
  const sub = validSub(googleSub);
  const mobile = validPhone(phone);
  if (!sub || !mobile) return { ok: false, error: LINK_ERROR.INVALID };
  // نفس مصدر تاريخ الحساب اللي تستخدمه صفحة الحساب: المخزَّن وحده، وبلا كتابة.
  const stored = await readAccountCreatedAtDetailed(mobile, { store });
  // فشل قراءة تاريخ الحساب = مشكلة قراءة (503)، مش طلب غلط — وبلا أي كتابة.
  if (stored.state === "error") {
    return { ok: false, error: LINK_ERROR.ORDERS_UNAVAILABLE, detail: stored.detail };
  }
  const accountMs = (await resolveAccountDateMs(mobile, { accountCreatedAt: stored.value })).ms;
  if (!Number.isFinite(accountMs)) return { ok: false, error: LINK_ERROR.INVALID };
  // نفس سقف القائمة بالحرف (ACCOUNT_ORDERS_LIST_MAX)، فالرقم هنا ما يسبقش الرقم
  // اللي هيظهر في القائمة.
  const phoneSide = await listAllAccountOrders({
    phone: mobile, rawPhone, accountDateMs: accountMs, now, store, max: ACCOUNT_ORDERS_LIST_MAX,
  });
  // قراءة قائمة الهاتف فشلت (أو رجعت ناقصة عبر المسار الاحتياطي): ممنوع نرجّع
  // مراجعة صفرية أو جزئية، وممنوع الربط على بيانات ناقصة. خطأ واضح وبلا كتابة.
  if (phoneSide.error) {
    console.error(JSON.stringify({ event: "account_link", code: "REVIEW_READ_FAILED", side: "phone", detail: phoneSide.error }));
    return { ok: false, error: LINK_ERROR.ORDERS_UNAVAILABLE, detail: phoneSide.error };
  }
  // صف زيادة على السقف: يفرّق «٢٠٠ بالظبط» من «أكتر من ٢٠٠» من غير قراءة الكل.
  let googleAll;
  try {
    googleAll = await subOrderRows(sub, {
      accountDateMs: accountMs, now, store, limit: ACCOUNT_ORDERS_LIST_MAX + 1,
    });
  } catch (error) {
    // نفس القاعدة على جانب جوجل: فشل قراءة = مفيش مراجعة ولا ربط.
    console.error(JSON.stringify({ event: "account_link", code: "REVIEW_READ_FAILED", side: "google", detail: describeError(error) }));
    return { ok: false, error: LINK_ERROR.ORDERS_UNAVAILABLE, detail: describeError(error) };
  }
  const googleRows = googleAll.slice(0, ACCOUNT_ORDERS_LIST_MAX);
  const phoneIds = new Set(phoneSide.orders.map((order) => order.id));
  const googleIds = new Set(googleRows.map((row) => row.id));
  let duplicates = 0;
  for (const id of googleIds) if (phoneIds.has(id)) duplicates += 1;
  return {
    ok: true,
    review: {
      accountDateMs: accountMs,
      // عدد صفوف قائمة الهاتف كما هي، بما فيها المعتّمة.
      phoneOrders: phoneIds.size,
      // كام صف منها معتّم — تتقال في الشاشة صريحة: «١٢ طلبًا، منها ٤ معتمة».
      phoneMasked: phoneSide.orders.filter((order) => order.masked).length,
      googleOrders: googleIds.size,
      googleMasked: googleRows.filter((row) => row.masked).length,
      duplicates,
      total: phoneIds.size + googleIds.size - duplicates,
      capped: phoneSide.capped || googleAll.length > ACCOUNT_ORDERS_LIST_MAX,
      fingerprint: reviewFingerprint([phoneIds, googleIds]),
    },
  };
}

/**
 * يربط الحسابين. يعيد { ok: true } أو { ok: false, error }.
 * `replay: true` حين يكون الربط قائمًا بالفعل لنفس الطرفين.
 */
export async function linkAccounts({ googleSub, phone, store = serverOrderStore, now = Date.now() } = {}) {
  const sub = validSub(googleSub);
  const mobile = validPhone(phone);
  if (!sub || !mobile) return { ok: false, error: LINK_ERROR.INVALID };

  for (let attempt = 0; attempt < 4; attempt++) {
    const [googleDoc, phoneDoc] = await Promise.all([
      store.get(GOOGLE_PROFILES, sub),
      store.get(PHONE_PROFILES, mobile),
    ]);
    const linkedPhone = validPhone(googleDoc?.data?.verifiedPhone);
    const linkedSub = validSub(phoneDoc?.data?.googleSub);
    // طرف مربوط بطرف آخر: رفض صريح، ولا كتابة.
    // حساب جوجل صار له رقم آخر / الرقم صار له حساب جوجل آخر.
    if (linkedPhone && linkedPhone !== mobile) return { ok: false, error: LINK_ERROR.GOOGLE_TAKEN };
    if (linkedSub && linkedSub !== sub) return { ok: false, error: LINK_ERROR.PHONE_TAKEN };
    if (linkedPhone === mobile && linkedSub === sub) return { ok: true, replay: true };

    const merged = mergeProfile(googleDoc?.data, phoneDoc?.data);
    const writes = [
      { collection: GOOGLE_PROFILES, id: sub, ...(googleDoc ? { version: googleDoc.version } : { create: true }),
        merge: true, data: { verifiedPhone: mobile, updatedAt: now, ...merged } },
      { collection: PHONE_PROFILES, id: mobile, ...(phoneDoc ? { version: phoneDoc.version } : { create: true }),
        merge: true, data: { googleSub: sub, updatedAt: now } },
    ];
    try {
      await store.commit(writes);
      return { ok: true, replay: false };
    } catch (error) {
      // تصادم نسخة: طلب متزامن سبقنا. نعيد القراءة: إما صار الربط لنا (نفس الطرفين)
      // أو صار لطرف آخر فنرفض.
      if (error?.code !== "ORDER_WRITE_CONFLICT") throw error;
    }
  }
  return { ok: false, error: LINK_ERROR.CONFLICT };
}
