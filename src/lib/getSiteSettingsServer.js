// src/lib/getSiteSettingsServer.js
//
// قراءة settings/siteSettings من داخل Server Components (مثل generateMetadata)
// بدون المرور عبر /api/site-settings — قراءة KV مباشرة لتفادي أي Round-trip HTTP إضافي.
//
// المسار: kvGet('site_settings_v1') [نفس المفتاح المستخدم في src/app/api/site-settings/route.js
//         وفي src/app/api/revalidate/route.js] → Firestore Lite فقط عند KV MISS الحقيقي.
//
// ملاحظة مهمة: هذه الدالة لا تُنشئ أي مصدر بيانات جديد ولا أي كاش جديد —
// هي فقط قارئ إضافي لنفس الكاش الموجود بالفعل، بنفس السياسة (content key = persistent,
// invalidation فقط عبر /api/revalidate). لا تأثير على SettingsContext أو الـ Client loading.

import { kvGet, kvSet } from "@/lib/kv-cache";
import { cache } from "react";

const SITE_SETTINGS_KEY = "site_settings_v1";

// KV read must never block the page shell: if KV is slower than this,
// render with defaults (null) instead of waiting — and do NOT fall through
// to Firestore, which would be slower still. A distinct sentinel is needed
// because a genuinely empty cache (null) must still fall through to Firestore.
const KV_READ_TIMEOUT = Symbol("kv-read-timeout");
const KV_READ_TIMEOUT_MS = 500;

/**
 * ملفوفة بـ React `cache()` عشان لو اتنادت أكتر من مرة في نفس الـ request
 * (مثلاً من generateMetadata وكمان من الـ layout نفسه) متجيبش أكتر من مرة.
 * لا تأثير على أي نظام تتبع/كتالوج — قراءة فقط.
 */
export const getSiteSettingsServer = cache(async () => {
  // 1. KV أولاً — الحالة الغالبة (HIT) لا تسبب أي Firestore read
  //    ولو KV بطيء أكتر من 500ms، نرجّع null (إعدادات افتراضية) بدل ما نعطّل الصفحة.
  try {
    const cached = await Promise.race([
      kvGet(SITE_SETTINGS_KEY),
      new Promise((resolve) => setTimeout(() => resolve(KV_READ_TIMEOUT), KV_READ_TIMEOUT_MS)),
    ]);
    if (cached === KV_READ_TIMEOUT) {
      console.warn("[getSiteSettingsServer] KV read timed out after 500ms, rendering with defaults");
      return null;
    }
    if (cached) return cached;
  } catch (err) {
    console.warn("[getSiteSettingsServer] KV read failed:", err?.message || err);
  }

  // 2. KV MISS فقط — Firestore Lite قراءة واحدة، ثم تخزينها لنفس المفتاح.
  //    الـ SDK يُحمَّل هنا بس، فطلبات الـ KV HIT لا تدفع ضريبة تشغيل Firebase.
  try {
    const { getDb } = await import("@/lib/firebase");
    const { doc, getDoc } = await import("firebase/firestore/lite");
    const db = getDb();
    const snap = await getDoc(doc(db, "settings", "siteSettings"));
    if (!snap.exists()) return null;

    const data = snap.data();
    // تخزين في KV بنفس السياسة الحالية (content key = persistent حتى يُحذف صراحة عبر /api/revalidate)
    await kvSet(SITE_SETTINGS_KEY, data);
    return data;
  } catch (err) {
    console.warn("[getSiteSettingsServer] Firestore fallback failed:", err?.message || err);
    return null;
  }
});
