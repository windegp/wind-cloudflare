// ============================================
// 🔐 مفاتيح تشغيل الحسابات (Feature flags)
// ============================================
//
// قالب واتساب للمصادقة (wind_account_otp_ar_v1) لسه PENDING عند Meta،
// فإرسال الأكواد الحقيقي مقفول في الإنتاج لحد ما المالك يأكد الموافقة.
// الاختبارات بتشتغل بلا أي إرسال حقيقي أصلًا (fetch متزيّف).

/** true فقط لو ACCOUNT_OTP_ENABLED = "true" بالحرف. أي قيمة تانية = مقفول. */
export function isAccountOtpEnabled(env = process.env) {
  return String(env?.ACCOUNT_OTP_ENABLED ?? "").trim().toLowerCase() === "true";
}

/** هل نسمح بإرسال كود حقيقي دلوقتي؟ (المفتاح + وجود توكن واتساب) */
export function canSendOtp(env = process.env) {
  return isAccountOtpEnabled(env) && Boolean(String(env?.WHATSAPP_ACCESS_TOKEN ?? "").trim());
}
