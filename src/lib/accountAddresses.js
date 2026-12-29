// ============================================
// 📮 دفتر العناوين — قواعد نقية بلا قراءة ولا كتابة
// ============================================
//
// قواعد ثابتة:
//   • حد أقصى خمسة عناوين للحساب.
//   • عنوان افتراضي واحد بالظبط طول الوقت: لو القائمة فيها عناوين وما فيهاش
//     افتراضي، الأول بيبقى الافتراضي؛ ولو فيه أكتر من واحد، الأول بيفضل.
//   • حذف آخر عنوان مرفوض: الحساب ما يفضلش بلا عنوان.
//   • حذف العنوان الافتراضي بينقل الصفة لعنوان تاني، مش بيسيبها فاضية.
//   • كل حقل نصّي بيتقصّ وبس؛ مفيش قيمة مخترعة.

export const MAX_ADDRESSES = 5;

const LIMITS = {
  label: 40,
  firstName: 60,
  lastName: 60,
  country: 60,
  address: 200,
  apartment: 120,
  city: 60,
  governorate: 60,
  postalCode: 12,
  phone: 20,
};

const ORDER = Object.keys(LIMITS);

function cleanText(value, max) {
  return String(value ?? "").trim().slice(0, max);
}

function newId() {
  const bytes = new Uint8Array(6);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return `addr-${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** عنوان واحد مطبَّع، أو null لو مفيش عنوان فعلي (بلا سطر عنوان). */
export function cleanAddress(input) {
  const out = {};
  for (const field of ORDER) out[field] = cleanText(input?.[field], LIMITS[field]);
  if (!out.address) return null;
  const id = cleanText(input?.id, 40) || newId();
  return { id, ...out, isDefault: input?.isDefault === true };
}

/** قائمة كاملة مطبَّعة: بلا تكرار، بحد أقصى، وبافتراضي واحد. */
export function cleanAddressList(input) {
  const list = [];
  const seen = new Set();
  for (const raw of Array.isArray(input) ? input : []) {
    const address = cleanAddress(raw);
    if (!address || seen.has(address.id)) continue;
    seen.add(address.id);
    list.push(address);
    if (list.length >= MAX_ADDRESSES) break;
  }
  if (list.length && !list.some((address) => address.isDefault)) list[0].isDefault = true;
  let defaultSeen = false;
  for (const address of list) {
    if (address.isDefault && defaultSeen) address.isDefault = false;
    if (address.isDefault) defaultSeen = true;
  }
  return list;
}

/** إضافة أو تعديل عنوان بنفس المعرّف. */
export function upsertAddress(list, input) {
  const address = cleanAddress(input);
  if (!address) return { ok: false, error: "invalid_address", addresses: list };
  const current = Array.isArray(list) ? list : [];
  const index = current.findIndex((row) => row.id === address.id);
  if (index === -1 && current.length >= MAX_ADDRESSES) {
    return { ok: false, error: "too_many_addresses", addresses: current };
  }
  const next = index === -1 ? [...current, address] : current.map((row, i) => (i === index ? { ...address, id: row.id } : row));
  return { ok: true, addresses: cleanAddressList(next) };
}

/** حذف عنوان: آخر عنوان مرفوض، والافتراضي بينقل الصفة. */
export function removeAddress(list, id) {
  const current = Array.isArray(list) ? list : [];
  const wanted = cleanText(id, 40);
  if (!current.some((row) => row.id === wanted)) return { ok: false, error: "not_found", addresses: current };
  if (current.length === 1) return { ok: false, error: "last_address", addresses: current };
  return { ok: true, addresses: cleanAddressList(current.filter((row) => row.id !== wanted)) };
}

/** تعيين الافتراضي: معرّف غير موجود مرفوض، والقائمة ما بتتغيّرش. */
export function setDefaultAddress(list, id) {
  const current = Array.isArray(list) ? list : [];
  const wanted = cleanText(id, 40);
  if (!current.some((row) => row.id === wanted)) return { ok: false, error: "not_found", addresses: current };
  return { ok: true, addresses: current.map((row) => ({ ...row, isDefault: row.id === wanted })) };
}

/** العنوان الافتراضي، أو أول عنوان، أو null. */
export function defaultAddress(list) {
  const current = Array.isArray(list) ? list : [];
  return current.find((row) => row.isDefault) || current[0] || null;
}

/** سطر عرض واحد: العنوان ثم المدينة ثم المحافظة. */
export function addressLine(address) {
  if (!address) return "";
  return [address.address, address.city, address.governorate].map((part) => String(part || "").trim()).filter(Boolean).join("، ");
}

// الحقول اللي الشيك آوت بيقراها من الملف كعنوان افتراضي واحد.
// الشيك آوت بيعمل قراءة واحدة للملف (/api/account/profile) ويملا الحقول
// الفاضية منها، فالعنوان الافتراضي لازم يكون في نفس الوثيقة.
export const DEFAULT_ADDRESS_FIELDS = ["city", "governorate", "address", "landmark"];

// الصف الافتراضي: اللي عليه isDefault، وإلا أول صف. مفيش اختراع صف.
export function defaultAddressRow(list) {
  const rows = Array.isArray(list) ? list : [];
  return rows.find((row) => row?.isDefault === true) || rows[0] || null;
}

/**
 * بينسخ حقول العنوان الافتراضي على حقول الملف. القيم الفاضية ما بتكتبش
 * فوق قيمة موجودة: صف ناقص ما بيمسحش عنوانًا معروفًا، ومسح الافتراضي
 * بيسيب آخر قيمة معروفة بدل ما يفضّي الملف.
 */
export function mergeDefaultAddressIntoProfile(fields, addresses) {
  const merged = { ...(fields || {}) };
  const row = defaultAddressRow(addresses);
  if (!row) return merged;
  for (const field of DEFAULT_ADDRESS_FIELDS) {
    const value = String(row[field] ?? "").trim();
    if (value) merged[field] = value;
  }
  // رقم العنوان الافتراضي كمان: الشيك آوت بيقرا `profile.phone`، ورقم صف
  // العنوان كان بيتحفظ في دفتر العناوين بس، فتصحيحه ماكانش بيوصل للشيك آوت.
  // الشكل لازم يكون صالح (01[0125] + ٨ أرقام): `cleanProfile` بيرفض الملف
  // كله لو الرقم مش صالح، فصف عنوان برقم غريب ما يوقفش حفظ الملف.
  const phone = String(row.phone ?? "").trim();
  if (/^01[0125]\d{8}$/.test(phone)) merged.phone = phone;
  return merged;
}
