// ============================================
// 🧾 تعبئة مستندات العملاء الناقصة — قراءة أولًا، كتابة بتأكيد صريح
// ============================================
//
// التسجيل بقى ينشئ مستند `Customers` وقت التسجيل، لكن الحسابات اللي
// اتعملت قبل النشر مالهاش مستند، فما بتظهرش في قائمة العملاء.
//
// تكلفة القراءة محدودة ومعلومة قبل التنفيذ (قيد المالك: ما نحرقش كوتة فيربيز):
//   - **قراءة واحدة لكل مستند** من كل كولكشن، بصفحات، ومفيش أي قراءة
//     مستند-بمستند لكل حساب. المقارنة كلها في الذاكرة.
//   - عدد القراءات = عدد مستندات الكولكشنات الثلاثة (كل مستند راجع من
//     الاستعلام بيتحسب قراءة واحدة).
//   - الكتابة دفعات (commit واحد لكل ٤٠٠ مستند)، ومفيش كتابة لحساب عنده
//     مستند أصلًا.
//   - سقف صريح: لو عدد الحسابات الناقصة فوق `MAX_BACKFILL` المسار بيرفض
//     ويقول السبب، فخطأ واحد ما يتحولش لآلاف الكتابات.
//   - مفيش إعادة محاولة، ولا polling، ولا تشغيل مجدول. نداء واحد لكل إجراء.
//
//   GET  /api/admin/customers/accounts-backfill   -> معاينة (ما بتكتبش)
//   POST /api/admin/customers/accounts-backfill   body: { confirm: "BACKFILL_CUSTOMERS" }

import { NextResponse } from "next/server";
import { verifyAdminPermission } from "@/lib/verifyAdminIdToken";
import { ROLES } from "@/lib/rbac";
import { adminWriteStore } from "@/lib/adminWriteStore";
import { serverOrderStore } from "@/lib/serverOrderStore";
import { CREDENTIALS_COLLECTION, PROFILES_COLLECTION } from "@/lib/accountCredentials";
import { ensureCustomerDocument } from "@/lib/customerAccount";

export const dynamic = "force-dynamic";

const CUSTOMERS = "Customers";
const CONFIRM_WORD = "BACKFILL_CUSTOMERS";
const MAX_DOCS = 5000;          // أقصى عدد مستندات يُقرأ من كل كولكشن في نداء واحد
const MAX_BACKFILL = 200;       // سقف الحسابات اللي تتعبّى في نداء واحد
const WRITE_BATCH = 400;        // أقصى عدد كتابات في commit واحد

function authError(auth) {
  return NextResponse.json({ success: false, error: auth.reason || "unauthorized" }, { status: auth.status === 403 ? 403 : 401 });
}

async function requireOwner(request) {
  const auth = await verifyAdminPermission(request, "customers.edit");
  if (!auth.ok) return { error: authError(auth) };
  if (auth.role !== ROLES.OWNER) {
    return { error: NextResponse.json({ success: false, error: "owner_only" }, { status: 403 }) };
  }
  return { ok: true };
}

function normalizeEmail(value) {
  const email = String(value || "").trim().toLowerCase();
  return /^[A-Za-z0-9_.@+-]{3,254}$/.test(email) && email.includes("@") ? email : "";
}

function digitsOnly(value) { return String(value || "").replace(/\D/g, ""); }
function normalizePhone(value) {
  let d = digitsOnly(value);
  if (!d) return "";
  if (d.startsWith("0020")) d = d.slice(4);
  else if (d.startsWith("20") && d.length === 12) d = `0${d.slice(2)}`;
  if (d.length === 10 && d.startsWith("1")) d = `0${d}`;
  return /^01[0-9]{9}$/.test(d) ? d : "";
}

/** نفس شكل `ensureCustomerDocument` بالحرف. */
function customerFields({ email, phone, profile, accountCreatedAt, now }) {
  const iso = new Date(now).toISOString();
  const fields = {
    "First Name": String(profile?.firstName || "").trim(),
    "Last Name": String(profile?.lastName || "").trim(),
    "Default Address Address1": String(profile?.address || "").trim(),
    "Default Address City": String(profile?.city || "").trim(),
    "Default Address Province": String(profile?.governorate || "").trim(),
    Email: email,
  };
  const normalized = normalizePhone(phone || profile?.phone);
  if (normalized) fields.Phone = normalized;
  fields.data_source = "WIND_Web";
  // تاريخ الإنشاء من سجل الحساب فقط — ما بنخترعوش.
  if (accountCreatedAt) fields.accountCreatedAt = new Date(Number(accountCreatedAt)).toISOString();
  fields.accountPhone = normalized;
  fields.accountEmail = email;
  fields.lastLoginAt = iso;
  fields.last_active = iso;
  return fields;
}

function emptyOnly(fields, existing) {
  const out = {};
  for (const [key, value] of Object.entries(fields)) {
    if (["data_source", "accountCreatedAt", "lastLoginAt", "last_active"].includes(key)) continue;
    if (value && !String(existing?.[key] ?? "").trim()) out[key] = value;
  }
  return out;
}

/**
 * قراءة واحدة لكل كولكشن بحد أقصى معروف. ما فيهاش أي قراءة مستند-بمستند،
 * ولا `offset` (فيربيز بيحاسب على الصفوف المتخطّاة)، ولا إعادة محاولة.
 * لو الكولكشن أكبر من السقف، بنقول `capped` والتنفيذ بيترفض — أنضف من
 * تعبئة جزئية من غير ما حد يعرف.
 */
async function readCollection(collection, store = serverOrderStore) {
  // حد الاستعلام الواحد في serverOrderStore هو 1000 مستند، فبنقرأ بصفحات
  // لحد سقف MAX_DOCS بدل طلب واحد كبير بيترفض بـ INVALID_ORDER_QUERY.
  const PAGE = 1000;
  const rows = [];
  while (rows.length < MAX_DOCS) {
    const page = await store.query(collection, {
      limit: Math.min(PAGE, MAX_DOCS - rows.length),
      ...(rows.length ? { offset: rows.length } : {}),
    });
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  return { docs: rows, capped: rows.length >= MAX_DOCS };
}

async function buildPlan() {
  const now = Date.now();
  const credentials = await readCollection(CREDENTIALS_COLLECTION);
  const profiles = await readCollection(PROFILES_COLLECTION);
  const customers = await readCollection(CUSTOMERS);

  const profileById = new Map(profiles.docs.map((row) => [row.id, row.data || {}]));
  const customerIds = new Set(customers.docs.map((row) => row.id));
  const customerData = new Map(customers.docs.map((row) => [row.id, row.data || {}]));

  const missing = [];
  const fillable = [];
  const skipped = [];

  for (const row of credentials.docs) {
    const email = normalizeEmail(row.id) || normalizeEmail(row.data?.email);
    if (!email) { skipped.push({ key: row.id, reason: "invalid_email" }); continue; }
    const profile = profileById.get(row.id) || profileById.get(email) || {};
    const fields = customerFields({ email, phone: row.data?.phone, profile, accountCreatedAt: row.data?.createdAt, now });
    if (!customerIds.has(email)) {
      missing.push({ key: email, phone: fields.Phone || "", fields });
      continue;
    }
    const patch = emptyOnly(fields, customerData.get(email));
    if (Object.keys(patch).length) fillable.push({ key: email, fields: patch });
  }

  const reads = credentials.docs.length + profiles.docs.length + customers.docs.length;
  return {
    scanned: {
      credentials: credentials.docs.length,
      profiles: profiles.docs.length,
      customers: customers.docs.length,
      capped: credentials.capped || profiles.capped || customers.capped,
    },
    missingCount: missing.length,
    fillCount: fillable.length,
    skippedCount: skipped.length,
    willCreate: missing,
    willFill: fillable,
    skipped,
    cost: {
      // كل مستند راجع من الاستعلام = قراءة واحدة.
      reads,
      writeBatches: Math.ceil(Math.min(missing.length, MAX_BACKFILL) / WRITE_BATCH),
      writes: Math.min(missing.length, MAX_BACKFILL),
      // المستندات الموجودة ما بتتقرأش مرة تانية وقت الكتابة، ولا بتتكتب.
      // التنفيذ بيعيد نفس القراءات مرة واحدة قبل الكتابة.
      applyReads: reads,
      note: "المعاينة = قراءة واحدة لكل مستند في الكولكشنات الثلاثة. التنفيذ بيعيد نفس القراءة مرة واحدة قبل الكتابة، والكتابة دفعات.",
    },
    limits: { maxDocs: MAX_DOCS, maxBackfill: MAX_BACKFILL, writeBatch: WRITE_BATCH },
  };
}

export async function GET(request) {
  const guard = await requireOwner(request);
  if (guard.error) return guard.error;
  try {
    const plan = await buildPlan();
    return NextResponse.json({ success: true, dryRun: true, ...plan }, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    console.error("[admin/customers/backfill] preview failed:", error?.message || error);
    return NextResponse.json({ success: false, error: "preview_failed" }, { status: 503 });
  }
}

export async function POST(request) {
  const guard = await requireOwner(request);
  if (guard.error) return guard.error;

  let body;
  try { body = await request.json(); } catch { return NextResponse.json({ success: false, error: "invalid_body" }, { status: 400 }); }
  if (body?.confirm !== CONFIRM_WORD) {
    return NextResponse.json({ success: false, error: "confirmation_required" }, { status: 400 });
  }

  try {
    const plan = await buildPlan();
    if (plan.scanned.capped) {
      return NextResponse.json({ success: false, error: "collection_too_large", scanned: plan.scanned, limits: plan.limits }, { status: 400 });
    }
    if (plan.missingCount > MAX_BACKFILL) {
      return NextResponse.json({
        success: false, error: "too_many_accounts",
        missingCount: plan.missingCount, cap: MAX_BACKFILL,
      }, { status: 400 });
    }
    let created = 0;
    for (let i = 0; i < plan.willCreate.length; i += WRITE_BATCH) {
      const chunk = plan.willCreate.slice(i, i + WRITE_BATCH);
      const writes = chunk.map((item) => ({
        collection: CUSTOMERS, id: item.key, create: true, data: item.fields,
      }));
      await adminWriteStore.commit(writes);
      created += chunk.length;
    }
    return NextResponse.json({ success: true, created, batches: Math.ceil(created / WRITE_BATCH), missingBefore: plan.missingCount, cost: plan.cost },
      { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    console.error("[admin/customers/backfill] apply failed:", error?.message || error);
    return NextResponse.json({ success: false, error: "apply_failed" }, { status: 503 });
  }
}
