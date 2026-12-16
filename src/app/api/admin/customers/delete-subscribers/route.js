import { NextResponse } from "next/server";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";
import {
  firestoreAdminDelete,
  firestoreAdminGet,
  parseFirestoreDoc,
} from "@/lib/firestoreAdmin";
import { hasOrderHistory, subscriberDeleteTargets } from "@/lib/subscriberDelete";

export const dynamic = "force-dynamic";

// حذف كامل لمشترك من الأدمن > العملاء > المشتركين:
// يمسح Customers وSubscribers (بالإيميل) وSubscriberGamePhones
// (بالتليفون) من السيرفر، فيرجع له البوب أب/اللعبة ويقدر يسجل من
// جديد ويأخذ الخصم كعميل جديد. من عنده طلبات سابقة لا يُحذف من هنا
// حفاظاً على تاريخ طلباته — يُبلَّغ عنه في skipped.
export async function POST(request) {
  const auth = await verifyAdminPermission(request, "orders.edit");
  if (!auth.ok) {
    return NextResponse.json(
      { success: false, error: auth.reason || "unauthorized" },
      { status: auth.status === 403 ? 403 : 401 },
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: "بيانات غير صحيحة." }, { status: 400 });
  }
  const ids = Array.isArray(body?.customerIds)
    ? [...new Set(body.customerIds.map((v) => String(v || "").trim()).filter(Boolean))]
    : [];
  if (!ids.length) {
    return NextResponse.json({ success: false, error: "لم يتم اختيار مشتركين." }, { status: 400 });
  }

  const deleted = [];
  const skipped = [];
  // Process every selected subscriber in batches of 50 — never silently
  // drop the remainder. deleted/skipped report the full selection.
  for (let start = 0; start < ids.length; start += 50) {
   for (const customerId of ids.slice(start, start + 50)) {
    try {
      const customer = parseFirestoreDoc(
        await firestoreAdminGet("Customers", customerId).catch(() => null),
      );
      if (hasOrderHistory(customer)) {
        skipped.push({ id: customerId, reason: "has_orders" });
        continue;
      }
      const emailGuess = String(customer?.Email || customerId).toLowerCase().trim();
      const subscriber = emailGuess.includes("@")
        ? parseFirestoreDoc(await firestoreAdminGet("Subscribers", emailGuess).catch(() => null))
        : null;
      const { emails, phones } = subscriberDeleteTargets(customerId, customer, subscriber);
      for (const email of emails) await firestoreAdminDelete("Subscribers", email);
      for (const phone of phones) await firestoreAdminDelete("SubscriberGamePhones", phone);
      await firestoreAdminDelete("Customers", customerId);
      deleted.push(customerId);
    } catch (error) {
      console.error("[delete-subscribers] failed:", customerId, error?.message);
      skipped.push({ id: customerId, reason: "error" });
    }
   }
  }

  return NextResponse.json({
    success: true,
    deleted,
    skipped,
    deletedCount: deleted.length,
    skippedCount: skipped.length,
    total: ids.length,
  });
}
