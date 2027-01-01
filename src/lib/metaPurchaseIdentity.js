// هوية Purchase السيرفري بنفس قيم باقي الأحداث في /api/fb-track، مُجزّأة قبل
// التخزين على المحاولة: external_id = [معرّف المتصفح، معرّف الحساب]، و db/ge
// بقواعد السن نفسها وقت إنشاء المحاولة.
import { readAccountEventData } from "@/lib/accountEventData";
import { metaAgeGenderFields } from "@/lib/metaAgeGender";

async function sha256(value) {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (!normalized) return "";
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalized));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function readPurchaseIdentity(request, visitorId) {
  const account = await readAccountEventData(request).catch(() => null);
  const ageGender = account ? metaAgeGenderFields({
    birthdate: account.fields?.birthdate, gender: account.fields?.gender }) : {};
  // نفس تطبيع /api/fb-track بالحرف: القيمة كاملة بلا قصّ، trim + lowercase.
  // أي قصّ هنا كان بيدي هاش مختلف لنفس المعرّف بين Purchase وباقي الأحداث.
  const [visitorHash, accountHash, db, ge] = await Promise.all([
    sha256(visitorId), sha256(account?.accountId),
    sha256(ageGender.db), sha256(ageGender.ge),
  ]);
  return { visitorHash, accountHash, db, ge };
}
