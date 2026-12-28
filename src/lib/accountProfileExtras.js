// ============================================
// 🧩 إضافات الملف — دفتر العناوين وتفضيلات التسويق
// ============================================
//
// مخزن واحد مستقل عن مستندات الملف القديمة: `WindAccountProfileExtras/{key}`.
// المفتاح من الجلسة نفسها: البريد لو موجود، وإلا الرقم. السبب إن الملف نفسه
// متوزّع على ثلاث كولكشنات حسب نوع الحساب، والإضافات دي مشترك فيها الكل.
//
// القراءة تفشل مغلقة: أي خطأ في القراءة يرجّع إضافات فاضية، وما بيمنعش
// عرض الصفحة.

import { serverOrderStore } from "@/lib/serverOrderStore";
import { cleanAddressList } from "@/lib/accountAddresses";

export const EXTRAS_COLLECTION = "WindAccountProfileExtras";

export const MARKETING_CHANNELS = ["email", "whatsapp"];

export const EMPTY_MARKETING = { email: "no", whatsapp: "no" };

/** مفتاح الإضافات من الجلسة: بريد مطبَّع، وإلا رقم، وإلا فراغ (مفيش تخزين). */
export function extrasKey(session) {
  const email = String(session?.email || "").trim().toLowerCase();
  if (email) return email;
  const phone = String(session?.phone || "").replace(/\D/g, "");
  return phone ? `phone:${phone}` : "";
}

/** تفضيلات التسويق: قناتان معروفتان فقط، والقيمة yes/no. */
export function cleanMarketing(input) {
  const out = { ...EMPTY_MARKETING };
  for (const channel of MARKETING_CHANNELS) {
    const value = String(input?.[channel] ?? "").trim().toLowerCase();
    out[channel] = value === "yes" ? "yes" : "no";
  }
  return out;
}

export async function readProfileExtras(session, { store = serverOrderStore } = {}) {
  const key = extrasKey(session);
  if (!key) return { addresses: [], marketing: { ...EMPTY_MARKETING } };
  try {
    const record = await store.get(EXTRAS_COLLECTION, key);
    const data = record?.data || {};
    return {
      addresses: cleanAddressList(data.addresses),
      marketing: cleanMarketing(data.marketing),
    };
  } catch (_) {
    return { addresses: [], marketing: { ...EMPTY_MARKETING } };
  }
}

/** حفظ كامل للإضافات: القائمتان بتتكتب زي ما هي بعد التنظيف. */
export async function saveProfileExtras(session, { addresses, marketing }, { store = serverOrderStore, now = Date.now() } = {}) {
  const key = extrasKey(session);
  if (!key) return { ok: false, error: "no_identity" };
  const existing = await store.get(EXTRAS_COLLECTION, key).catch(() => null);
  const data = {
    addresses: cleanAddressList(addresses),
    marketing: cleanMarketing(marketing),
    updatedAt: now,
  };
  await store.commit([{
    collection: EXTRAS_COLLECTION,
    id: key,
    ...(existing ? { version: existing.version, merge: true } : { create: true }),
    data,
  }]);
  return { ok: true, ...data };
}
