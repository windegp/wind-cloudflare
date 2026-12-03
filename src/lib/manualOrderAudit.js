// ============================================
// 🧾 MANUAL ORDER AUDIT — مين أنشأ الطلب اليدوي
// ============================================
//
// الطلب اليدوي بيتحسب بيعة حقيقية وبيبعث إيميل للعميل وحدث Meta، فمحتاج
// أثر يقول مين من الموظفين عمله. الحفظ الأساسي في durableCheckout ما
// بيعرفش الموظف، فالكتابة دي إضافية على نفس مستند الطلب في Orders:
//
//   manualOrderCreatedBy      uid الموظف
//   manualOrderCreatedByRole  دوره (orders / admin / ...)
//   manualOrderCreatedAt      وقت الإنشاء بتوقيت القاهرة
//   manualOrderSource         ثابت: admin_manual_order
//
// القواعد:
// - الكتابة إضافية (merge) وبشرط النسخة، زي باقي مسارات الأدمن.
// - أول تسجيل بيفوز: لو فيه تسجيل موجود مش بنستبدله، عشان الأثر ما يتزحلقش
//   لو موظف تاني أعاد المحاولة.
// - فشل الكتابة ما بيفشّلش الطلب أبدًا — بيرجع { recorded: false } وخلاص.

import { getCairoTimestamp } from "@/lib/analytics-helpers";
import { serverOrderStore } from "@/lib/serverOrderStore";

export const MANUAL_ORDER_AUDIT_SOURCE = "admin_manual_order";

export function manualOrderAuditFields({ uid, role, at }) {
  return {
    manualOrderCreatedBy: String(uid),
    manualOrderCreatedByRole: role ? String(role) : null,
    manualOrderCreatedAt: at,
    manualOrderSource: MANUAL_ORDER_AUDIT_SOURCE,
  };
}

export async function recordManualOrderCreator(
  { orderId, uid, role, now = getCairoTimestamp },
  { store = serverOrderStore } = {},
) {
  if (!orderId || !uid) return { recorded: false, reason: "missing_identity" };

  let record;
  try {
    record = await store.get("Orders", orderId);
  } catch {
    return { recorded: false, reason: "read_failed" };
  }
  if (!record) return { recorded: false, reason: "order_not_found" };

  // أول تسجيل بيفوز: أي إعادة محاولة من موظف تاني ما بتغيّرش الاسم.
  const existing = record.data?.manualOrderCreatedBy;
  if (existing) {
    return { recorded: true, existing: true, sameStaff: existing === String(uid) };
  }

  try {
    await store.commit([
      {
        collection: "Orders",
        id: orderId,
        version: record.version,
        merge: true,
        data: manualOrderAuditFields({ uid, role, at: now() }),
      },
    ]);
  } catch (error) {
    return { recorded: false, reason: error?.code || "write_failed" };
  }
  return { recorded: true, existing: false, sameStaff: true };
}
