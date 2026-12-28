// من الطلب لـFirestore ومن غير أي mock للطبقة الوسطى: المسار الحقيقي +
// `adminWriteStore` الحقيقي + `firestoreAdminCommit` الحقيقي، والـfetch
// وحده وهمي (Firestore REST بمخزن في الذاكرة).
//
// السيناريو بقى تغييرًا فعليًا أثناء الطلب: المستند بيتقرأ بنسخة، وبعد
// القراءة بيتغيّر (updateTime جديد + حقل جديد) — زي موظف تاني بيعدّل
// العميل في نفس اللحظة. الدفعة (حذف بشرط النسخة القديمة + صف تدقيق)
// بترجع FAILED_PRECONDITION وما بتتطبقش، فالعميل لسه موجود ومفيش صف تدقيق.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ verifyAdminPermission: vi.fn() }));

vi.mock("@/lib/verifyAdminIdToken", () => ({
  verifyAdminPermission: mocks.verifyAdminPermission,
}));
vi.mock("@/lib/googleServiceAccount", () => ({ getGoogleAccessToken: async () => "t" }));

import { POST as DELETE_CUSTOMER } from "@/app/api/admin/customers/[id]/delete/route";

const EMAIL = "windegp@gmail.com";
const PROJECT = "p";
const DOC_PATH = `projects/${PROJECT}/databases/(default)/documents/Customers/${EMAIL}`;
const READ_VERSION = "2026-12-28T05:00:00.000000Z";
const CHANGED_VERSION = "2026-12-28T05:00:07.000000Z";

/** Firestore REST وهمي بيحفظ الحالة ويحترم currentDocument.updateTime. */
function firestoreFake({ changeAfterRead = true } = {}) {
  const docs = new Map();
  docs.set(DOC_PATH, {
    fields: {
      Email: { stringValue: EMAIL },
      Phone: { stringValue: "01055351494" },
      "Total Orders": { integerValue: "2" },
    },
    updateTime: READ_VERSION,
  });
  const calls = [];
  let readOnce = false;

  const commit = (body) => {
    // فحص الشروط المسبقة على كل الكتابات قبل أي تطبيق (زي Firestore).
    for (const write of body.writes) {
      const name = write.delete || write.update?.name || write.transform?.document;
      const expected = write.currentDocument?.updateTime;
      const stored = docs.get(name);
      if (expected && stored?.updateTime !== expected) {
        return new Response(JSON.stringify({
          error: { code: 400, status: "FAILED_PRECONDITION", message: "the stored version does not match" },
        }), { status: 400 });
      }
    }
    for (const write of body.writes) {
      const name = write.delete || write.update?.name;
      if (write.delete) docs.delete(name);
      else docs.set(name, { fields: write.update.fields, updateTime: "applied" });
    }
    return new Response("{}", { status: 200 });
  };

  const fetchImpl = async (url, options = {}) => {
    const href = String(url);
    const method = options.method || "GET";
    const body = options.body ? JSON.parse(options.body) : null;
    calls.push({ href, method, body });

    if (href.includes(":commit")) return commit(body);

    const single = href.match(/\/documents\/(Customers\/.+)$/);
    if (single && method === "GET") {
      const name = `projects/${PROJECT}/databases/(default)/documents/${decodeURIComponent(single[1])}`;
      const doc = docs.get(name);
      if (!doc) return new Response(JSON.stringify({ error: { code: 404, status: "NOT_FOUND" } }), { status: 404 });
      const snapshot = { name, fields: doc.fields, updateTime: doc.updateTime };
      if (changeAfterRead && !readOnce) {
        readOnce = true;
        // تغيير فعلي بعد القراءة: نسخة جديدة + حقل جديد
        docs.set(name, {
          fields: { ...doc.fields, "First Name": { stringValue: "Edited by someone else" } },
          updateTime: CHANGED_VERSION,
        });
      }
      return new Response(JSON.stringify(snapshot), { status: 200 });
    }

    if (href.includes("/documents/Customers")) {
      const documents = [...docs.entries()]
        .filter(([name]) => name.includes("/documents/Customers/"))
        .map(([name, doc]) => ({ name, fields: doc.fields, updateTime: doc.updateTime }));
      return new Response(JSON.stringify({ documents }), { status: 200 });
    }
    return new Response("{}", { status: 200 });
  };

  return { docs, calls, fetchImpl };
}

let fake;
beforeEach(() => {
  process.env.FIREBASE_PROJECT_ID = PROJECT;
  mocks.verifyAdminPermission.mockReset();
  mocks.verifyAdminPermission.mockResolvedValue({ ok: true, uid: "owner-uid", role: "owner", status: 200 });
  fake = firestoreFake();
  globalThis.fetch = vi.fn(fake.fetchImpl);
});

const request = () => new Request(`https://windeg.com/api/admin/customers/${encodeURIComponent(EMAIL)}/delete`, {
  method: "POST",
  headers: { "Content-Type": "application/json", authorization: "Bearer t" },
  body: JSON.stringify({ identifier: EMAIL }),
});

describe("حذف عميل — تغيير المستند بين القراءة والـcommit", () => {
  it("answers 409 customer_changed, deletes nothing and writes no audit row", async () => {
    const res = await DELETE_CUSTOMER(request(), { params: Promise.resolve({ id: EMAIL }) });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error).toBe("customer_changed");

    // دفعة واحدة بس: الحذف (بنسخة القراءة القديمة) + صف التدقيق
    const commits = fake.calls.filter((call) => call.href.includes(":commit"));
    expect(commits).toHaveLength(1);
    const writes = commits[0].body.writes;
    expect(writes).toHaveLength(2);
    expect(writes[0]).toEqual({
      delete: DOC_PATH,
      currentDocument: { updateTime: READ_VERSION },
    });
    expect(writes[1].update.name).toContain("/documents/WindAdminAudit/");

    // العميل لسه موجود (بنسخة المتغيّر)، ومفيش أي صف تدقيق اتكتب
    const stored = fake.docs.get(DOC_PATH);
    expect(stored).toBeDefined();
    expect(stored.updateTime).toBe(CHANGED_VERSION);
    expect(stored.fields["First Name"].stringValue).toBe("Edited by someone else");
    const auditDocs = [...fake.docs.keys()].filter((name) => name.includes("/WindAdminAudit/"));
    expect(auditDocs).toEqual([]);

    // مفيش إعادة محاولة ولا كتابة تانية
    expect(fake.calls.filter((call) => call.href.includes(":commit"))).toHaveLength(1);
  });
});
