#!/usr/bin/env node
// ============================================
// 🧾 تعبئة مستندات Customers للحسابات القديمة (قراءة أولًا، كتابة بأمر صريح)
// ============================================
//
// المشكلة: إصلاح «التسجيل ينشئ مستند Customers» بيشتغل وقت التسجيل بس.
// أي حساب اتعمل قبل النشر مالهوش مستند، فما بيظهرش في قائمة العملاء.
//
// السكربت ده بيمشي على `WindAccountCredentials` (معرّف المستند = البريد
// المطبَّع) وبيشوف مين مالهوش `Customers/{email}`، ويطبع الخطة.
//
// الأمان:
//   - **dry-run افتراضي**. ما بيكتبش أي حاجة غير بـ`--apply`.
//   - نفس شكل `ensureCustomerDocument`: نفس الحقول، `data_source: "WIND_Web"`،
//     `last_active`، وبلا أي عدّاد.
//   - **ما بيلمسش مستند عميل موجود** غير إنه يكمّل الحقول الفاضية بس
//     (وبس لو `--fill-empty`). العدّادات والحالة والشرائح خارج القائمة.
//   - ما بيكتبش `Total Orders` ولا `Total Spent` ولا `status` ولا `segments`.
//   - كل قراءة GET. الكتابة الوحيدة POST (إنشاء) أو PATCH (تعبئة) — وبس مع --apply.
//
// التشغيل:
//   FIREBASE_PROJECT_ID=... FIREBASE_CLIENT_EMAIL=... FIREBASE_PRIVATE_KEY=... \
//     node scripts/backfill-customers.mjs                 # dry-run
//   ... node scripts/backfill-customers.mjs --apply        # إنشاء المستندات الناقصة
//   ... node scripts/backfill-customers.mjs --apply --fill-empty
//   node scripts/backfill-customers.mjs --dry-run --fixture /tmp/accounts.json
//
// الخروج: 2 لو مفيش بيانات اعتماد ومفيش fixture.

import fs from "node:fs";
import crypto from "node:crypto";

const CREDENTIALS = "WindAccountCredentials";
const PROFILES = "WindAccountProfiles";
const CUSTOMERS = "Customers";
const PAGE = 300;

const argv = process.argv.slice(2);
const has = (flag) => argv.includes(flag);
const val = (flag) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : ""; };

const APPLY = has("--apply");
const FILL_EMPTY = has("--fill-empty");
const FIXTURE = val("--fixture");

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

/** نفس شكل ensureCustomerDocument بالحرف (src/lib/customerAccount.js). */
function buildCustomerData({ email, phone, profile, now, accountCreatedAt }) {
  const iso = new Date(now).toISOString();
  const p = profile || {};
  const data = {
    "First Name": String(p.firstName || "").trim(),
    "Last Name": String(p.lastName || "").trim(),
    "Default Address Address1": String(p.address || "").trim(),
    "Default Address City": String(p.city || "").trim(),
    "Default Address Province": String(p.governorate || "").trim(),
    Email: email,
  };
  const normalized = normalizePhone(phone || p.phone);
  if (normalized) data.Phone = normalized;
  data.data_source = "WIND_Web";
  // تاريخ إنشاء الحساب بيتكتب من سجل الحساب نفسه فقط — ما بنخترعوش.
  // من غيره الصفحة بتحسبه من أقدم طلب (نفس سلوك `resolveAccountDateMs`).
  if (accountCreatedAt) data.accountCreatedAt = new Date(Number(accountCreatedAt)).toISOString();
  data.accountPhone = normalized;
  data.accountEmail = email;
  data.lastLoginAt = iso;
  data.last_active = iso;
  return data;
}

/** الحقول اللي تتعبّى في مستند موجود — الفاضي بس، وبلا أي عدّاد. */
function fillOnly(data, existing) {
  const fill = {};
  for (const [key, value] of Object.entries(data)) {
    if (["data_source", "accountCreatedAt", "lastLoginAt", "last_active"].includes(key)) continue;
    if (value && !String(existing?.[key] ?? "").trim()) fill[key] = value;
  }
  return fill;
}

// ── Firestore REST (قراءة + كتابة محدودة) ───────────────────────────
function pem() {
  return String(process.env.FIREBASE_PRIVATE_KEY || "").replace(/\\n/g, "\n");
}

async function accessToken() {
  const { FIREBASE_PROJECT_ID: projectId, FIREBASE_CLIENT_EMAIL: clientEmail } = process.env;
  if (!projectId || !clientEmail || !pem()) return null;
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
  const claim = Buffer.from(JSON.stringify({
    iss: clientEmail, scope: "https://www.googleapis.com/auth/datastore",
    aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600,
  })).toString("base64url");
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(`${header}.${claim}`);
  const signature = signer.sign(pem(), "base64url");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${header}.${claim}.${signature}` }),
  });
  if (!res.ok) throw new Error(`token_failed ${res.status}`);
  const body = await res.json();
  return body.access_token;
}

const base = () => `https://firestore.googleapis.com/v1/projects/${process.env.FIREBASE_PROJECT_ID}/databases/(default)/documents`;

function decode(fields = {}) {
  const out = {};
  for (const [k, v] of Object.entries(fields)) {
    if ("stringValue" in v) out[k] = v.stringValue;
    else if ("integerValue" in v) out[k] = Number(v.integerValue);
    else if ("doubleValue" in v) out[k] = Number(v.doubleValue);
    else if ("booleanValue" in v) out[k] = v.booleanValue;
    else if ("timestampValue" in v) out[k] = v.timestampValue;
    else if ("arrayValue" in v) out[k] = (v.arrayValue.values || []).map((x) => x.stringValue ?? x);
  }
  return out;
}

async function listDocs(token, collection, pageToken = "") {
  const url = `${base()}/${collection}?pageSize=${PAGE}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`${collection}_list_failed_${res.status}`);
  const body = await res.json();
  return { docs: body.documents || [], next: body.nextPageToken || "" };
}

async function getDoc(token, collection, id) {
  const res = await fetch(`${base()}/${collection}/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${collection}_get_failed_${res.status}`);
  return decode((await res.json()).fields);
}

async function createDoc(token, collection, id, data) {
  const fields = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, { stringValue: String(v ?? "") }]));
  const res = await fetch(`${base()}/${collection}?documentId=${encodeURIComponent(id)}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ fields }),
  });
  if (!res.ok) throw new Error(`${collection}_create_failed_${res.status}`);
}

async function patchDoc(token, collection, id, data) {
  const mask = Object.keys(data).map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join("&");
  const fields = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, { stringValue: String(v ?? "") }]));
  const res = await fetch(`${base()}/${collection}/${encodeURIComponent(id)}?${mask}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ fields }),
  });
  if (!res.ok) throw new Error(`${collection}_patch_failed_${res.status}`);
}

// ── الخطة ───────────────────────────────────────────────────────────
async function plan({ credentials, profiles, customers, now }) {
  const create = [];
  const fill = [];
  const skipped = [];
  for (const { id, data } of credentials) {
    const email = normalizeEmail(id) || normalizeEmail(data?.email);
    if (!email) { skipped.push({ id, reason: "invalid_email" }); continue; }
    const profile = profiles.get(id) || profiles.get(email) || null;
    const built = buildCustomerData({ email, phone: data?.phone, profile, now, accountCreatedAt: data?.createdAt });
    const existing = customers.get(email);
    if (!existing) { create.push({ id: email, data: built, sourceAccount: id }); continue; }
    const patch = fillOnly(built, existing);
    if (Object.keys(patch).length) fill.push({ id: email, patch });
  }
  return { create, fill, skipped };
}

async function main() {
  const now = Date.now();
  let credentials = [];
  let profiles = new Map();
  let customers = new Map();

  if (FIXTURE) {
    const raw = JSON.parse(fs.readFileSync(FIXTURE, "utf8"));
    credentials = (raw.credentials || []).map((c) => ({ id: c.id, data: c.data || {} }));
    profiles = new Map((raw.profiles || []).map((p) => [p.id, p.data || {}]));
    customers = new Map((raw.customers || []).map((c) => [c.id, c.data || {}]));
  } else {
    const token = await accessToken();
    if (!token) {
      console.error("مفيش بيانات اعتماد (FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY) ومفيش --fixture.");
      process.exit(2);
    }
    for (const collection of [CREDENTIALS, PROFILES, CUSTOMERS]) {
      let pageToken = "";
      do {
        const { docs, next } = await listDocs(token, collection, pageToken);
        for (const doc of docs) {
          const id = doc.name.split("/").pop();
          if (collection === CREDENTIALS) credentials.push({ id, data: decode(doc.fields) });
          else if (collection === PROFILES) profiles.set(id, decode(doc.fields));
          else customers.set(id, decode(doc.fields));
        }
        pageToken = next;
      } while (pageToken);
    }
    const result = await plan({ credentials, profiles, customers, now });
    report(result);
    if (!APPLY) { console.log("\n(dry-run — مفيش كتابة. استخدم --apply للتنفيذ.)"); return; }
    for (const item of result.create) await createDoc(token, CUSTOMERS, item.id, item.data);
    if (FILL_EMPTY) for (const item of result.fill) await patchDoc(token, CUSTOMERS, item.id, item.patch);
    console.log(`\nتم: ${result.create.length} مستند جديد${FILL_EMPTY ? `، و${result.fill.length} تعبئة` : ""}.`);
    return;
  }

  const result = await plan({ credentials, profiles, customers, now });
  report(result);
  console.log("\n(dry-run على fixture — مفيش كتابة.)");
}

function report({ create, fill, skipped }) {
  console.log(`حسابات بدون مستند عميل: ${create.length}`);
  console.log(`حسابات مستندها موجود وناقصه حقول فاضية: ${fill.length}`);
  if (skipped.length) console.log(`متخطّى (بريد غير صالح): ${skipped.length}`);
  for (const item of create) {
    console.log(`\n+ ${item.id}`);
    console.log(`  مفاتيح ستُكتب: ${Object.keys(item.data).join(", ")}`);
    console.log(`  (من حساب ${item.sourceAccount})`);
  }
  for (const item of fill) {
    console.log(`\n~ ${item.id}`);
    console.log(`  حقول فاضية ستُكمَل: ${Object.keys(item.patch).join(", ")}`);
  }
  console.log("\nمستندات موجودة لها عدّادات: تتعبّى حقولها الفاضية بس، والعدّادات والحالة والشرائح ما تتلمسش أبدًا.");
}

main().catch((error) => { console.error("فشل:", error.message); process.exit(1); });
