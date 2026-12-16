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
  // Explicit emails from the admin UI (selected rows / orphan cleanup):
  // the server must not depend solely on the Customers doc shape, and an
  // orphan Subscribers doc (Customers already deleted) must be reachable.
  const explicitEmails = Array.isArray(body?.emails)
    ? [...new Set(body.emails.map((v) => String(v || "").toLowerCase().trim()).filter((v) => v.includes("@")))]
    : [];
  if (!ids.length && !explicitEmails.length) {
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
      const emailGuess = String(customer?.Email || customer?.email || customerId).toLowerCase().trim();
      let subscriber = emailGuess.includes("@")
        ? parseFirestoreDoc(await firestoreAdminGet("Subscribers", emailGuess).catch(() => null))
        : null;
      if (!subscriber) {
        // Customers doc keyed by phone with no usable Email field (or
        // already deleted): resolve the email via SubscriberGamePhones.
        const phoneGuess = String(customer?.Phone || customer?.phone || customerId).replace(/[^0-9]/g, "");
        if (phoneGuess.length >= 10) {
          const phoneDoc = parseFirestoreDoc(
            await firestoreAdminGet("SubscriberGamePhones", phoneGuess).catch(() => null),
          );
          if (phoneDoc?.email) {
            subscriber = parseFirestoreDoc(
              await firestoreAdminGet("Subscribers", String(phoneDoc.email).toLowerCase()).catch(() => null),
            ) || phoneDoc;
          }
        }
      }
      const { emails, phones } = subscriberDeleteTargets(customerId, customer, subscriber);
      const sel = (Array.isArray(body?.selections) ? body.selections : [])
        .find((x) => String(x?.id || "") === customerId);
      const selEmail = String(sel?.email || "").toLowerCase().trim();
      if (selEmail.includes("@") && !emails.includes(selEmail)) emails.push(selEmail);
      const selPhone = String(sel?.phone || "").replace(/[^0-9]/g, "");
      if (selPhone.length >= 10 && !phones.includes(selPhone)) phones.push(selPhone);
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

  if (!ids.length && explicitEmails.length) {
    for (const email of explicitEmails) {
      try {
        const subscriber = parseFirestoreDoc(
          await firestoreAdminGet("Subscribers", email).catch(() => null),
        );
        const { emails, phones } = subscriberDeleteTargets(email, null, subscriber);
        for (const e of emails) await firestoreAdminDelete("Subscribers", e);
        for (const phone of phones) {
          await firestoreAdminDelete("SubscriberGamePhones", phone);
          const byPhone = parseFirestoreDoc(
            await firestoreAdminGet("Customers", phone).catch(() => null),
          );
          if (byPhone && !hasOrderHistory(byPhone)) {
            await firestoreAdminDelete("Customers", phone);
          }
        }
        const byEmail = parseFirestoreDoc(
          await firestoreAdminGet("Customers", email).catch(() => null),
        );
        if (byEmail && !hasOrderHistory(byEmail)) {
          await firestoreAdminDelete("Customers", email);
        }
        deleted.push(email);
      } catch (error) {
        console.error("[delete-subscribers] orphan purge failed:", email, error?.message);
        skipped.push({ id: email, reason: "error" });
      }
    }
  }

  return NextResponse.json({
    success: true,
    deleted,
    skipped,
    deletedCount: deleted.length,
    skippedCount: skipped.length,
    total: ids.length || explicitEmails.length,
  });
}
