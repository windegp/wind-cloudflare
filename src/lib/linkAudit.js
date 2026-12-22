// ============================================
// 🔗 سجل تدقيق الربط — إضافة فقط، بسلسلة تجزئة
// ============================================
//
// `WindLinkAudit` سجل لا يُعدَّل ولا يُحذف. الحماية الحقيقية أن هذا الملف
// لا يصدّر أي كتابة `update` أو `delete`: كل ما ينتجه `create: true`، فأي
// كتابة تمرّ من هنا إمّا تُنشئ صفًّا جديدًا أو تفشل.
//
// والسلسلة (`prevHash` + `hash`) كاشف لا درع: لو عدّل أحد صفًّا في المنتصف
// بقاعدة أو من الكونسول، انكسرت السلسلة من عنده، و`verifyAuditChain` ترميه.
//
// التجزئة تُحسب على الحقول المرتّبة (بدون `hash` نفسه) مع `prevHash`،
// فتجزئتان لصفيّن مختلفين لا تتساويان ولو تشابهت الحقول.

export const LINK_AUDIT_COLLECTION = "WindLinkAudit";
export const ORDER_LINKS_COLLECTION = "WindOrderLinks";

// "hide"/"unhide" ليستا حركة على الرابط بل على عرضه للعميل: تُسجَّلان في نفس
// السلسلة لأن السجل هو مكان كل ما يمسّ ظهور طلب لحساب، وأي إخفاء يجب أن يترك أثرًا.
export const LINK_ACTIONS = ["link", "unlink", "relink", "correct", "hide", "unhide"];
export const LINK_METHODS = [
  "checkout_session",
  "login_claim",
  "order_number_claim",
  "admin_manual",
  "backfill",
];
export const LINK_ACTOR_TYPES = ["system", "customer", "admin"];

// الحقول التي تدخل التجزئة، بهذا الترتيب. أي حقل خارجها لا يؤثر في السلسلة،
// فأي حقل جديد يجب أن يُضاف هنا صراحةً وإلا صار غير محمي.
const HASHED_FIELDS = [
  "schemaVersion",
  "orderId",
  "seq",
  "action",
  "method",
  "actorType",
  "actorId",
  "accountPhone",
  "previousAccountPhone",
  "customerId",
  "at",
  "orderCreatedAt",
  "reason",
  "prevHash",
];

function text(value, length = 200) {
  return String(value ?? "").trim().slice(0, length);
}

/** ترتيب مفاتيح ثابت: JSON بمفاتيح مرتّبة حتى تتساوى التجزئة على كل محرّك. */
export function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .filter((key) => value[key] !== undefined)
        .map((key) => [key, canonicalize(value[key])]),
    );
  }
  return value;
}

export async function sha256Hex(value) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(String(value)),
  );
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** الصف كما يُكتب في Firestore، بعد التطبيع، وقبل حساب `hash`. */
export function normalizeAuditRow(row = {}) {
  const seq = Number(row.seq);
  const action = LINK_ACTIONS.includes(row.action) ? row.action : null;
  const method = LINK_METHODS.includes(row.method) ? row.method : null;
  const actorType = LINK_ACTOR_TYPES.includes(row.actorType) ? row.actorType : null;
  return {
    schemaVersion: 1,
    orderId: text(row.orderId, 120),
    seq: Number.isInteger(seq) && seq > 0 ? seq : 0,
    action,
    method,
    actorType,
    actorId: text(row.actorId, 120),
    accountPhone: text(row.accountPhone, 20),
    previousAccountPhone: text(row.previousAccountPhone, 20),
    customerId: text(row.customerId, 120),
    at: text(row.at, 40),
    orderCreatedAt: text(row.orderCreatedAt, 40),
    reason: text(row.reason, 300),
    prevHash: text(row.prevHash, 64),
  };
}

/** التحقق من صحة الصف قبل حساب التجزئة: صف ناقص لا يُكتب. */
export function assertAuditRow(row) {
  if (!row.orderId) throw new Error("LINK_AUDIT_ORDER_ID_REQUIRED");
  if (!row.action) throw new Error("LINK_AUDIT_ACTION_INVALID");
  if (!row.method) throw new Error("LINK_AUDIT_METHOD_INVALID");
  if (!row.actorType) throw new Error("LINK_AUDIT_ACTOR_TYPE_INVALID");
  if (!row.seq) throw new Error("LINK_AUDIT_SEQ_INVALID");
  if (!row.at || !Number.isFinite(Date.parse(row.at))) throw new Error("LINK_AUDIT_AT_INVALID");
  if (row.prevHash && !/^[0-9a-f]{64}$/.test(row.prevHash)) throw new Error("LINK_AUDIT_PREV_HASH_INVALID");
  return row;
}

/** تجزئة صف واحد: sha256 على الحقول المحمية مرتّبة + prevHash. */
export async function auditHash(row) {
  const payload = {};
  for (const field of HASHED_FIELDS) payload[field] = row[field] ?? "";
  return sha256Hex(JSON.stringify(canonicalize(payload)));
}

/**
 * الوحدة الوحيدة التي تكتب في السجل.
 * تُضيف كتابة `create: true` إلى قائمة كتابات الـcommit الذي يبنيه المُنادي،
 * وتُعيد الصفّ كما كُتب (مع `hash`) لأجل الاختبار والسجل.
 */
export async function appendLinkAudit(writes, row) {
  if (!Array.isArray(writes)) throw new Error("LINK_AUDIT_WRITES_REQUIRED");
  const normalized = assertAuditRow(normalizeAuditRow(row));
  const hash = await auditHash(normalized);
  const data = { ...normalized, hash };
  writes.push({
    collection: LINK_AUDIT_COLLECTION,
    id: `${normalized.orderId}.${String(normalized.seq).padStart(6, "0")}`,
    create: true,
    data,
  });
  return data;
}

/**
 * يتحقق من سلسلة صفوف طلب واحد: تسلسل بلا فراغ من 1، وprevHash لكل صف
 * يساوي hash الصف السابق، وأن hash كل صف يطابق محتواه.
 * يُعيد { ok, brokenAt } — لا يرمي، لأن قارئ السجل في الإدارة يجب أن يعرض
 * الكسر بدل أن يسقط.
 */
export async function verifyAuditChain(rows = []) {
  const ordered = [...rows].sort((a, b) => Number(a.seq) - Number(b.seq));
  let prevHash = "";
  for (let index = 0; index < ordered.length; index += 1) {
    const row = normalizeAuditRow(ordered[index]);
    if (row.seq !== index + 1) return { ok: false, brokenAt: ordered[index]?.seq ?? null, reason: "SEQ_GAP" };
    if ((row.prevHash || "") !== prevHash) return { ok: false, brokenAt: row.seq, reason: "PREV_HASH_MISMATCH" };
    const expected = await auditHash(row);
    if (expected !== String(ordered[index].hash || "")) {
      return { ok: false, brokenAt: row.seq, reason: "HASH_MISMATCH" };
    }
    prevHash = expected;
  }
  return { ok: true, brokenAt: null, count: ordered.length, head: prevHash };
}
