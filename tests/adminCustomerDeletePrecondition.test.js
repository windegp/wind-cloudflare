// من الطلب لـFirestore ومن غير أي mock للطبقة الوسطى: المسار الحقيقي +
// `adminWriteStore` الحقيقي + `firestoreAdminCommit` الحقيقي، والـfetch
// وحده وهمي (Firestore REST). الهدف: شرط النسخة لما يفشل، الرد لازم يكون
// 409 customer_changed، والدفعة كلها (حذف + تدقيق) تترفض مع بعض.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ verifyAdminPermission: vi.fn() }));

vi.mock("@/lib/verifyAdminIdToken", () => ({
  verifyAdminPermission: mocks.verifyAdminPermission,
}));
vi.mock("@/lib/googleServiceAccount", () => ({ getGoogleAccessToken: async () => "t" }));

import { POST as DELETE_CUSTOMER } from "@/app/api/admin/customers/[id]/delete/route";

const EMAIL = "windegp@gmail.com";
const DOC_PATH = `projects/p/databases/(default)/documents/Customers/${EMAIL}`;
const CUSTOMER_FIELDS = {
  Email: { stringValue: EMAIL },
  Phone: { stringValue: "01055351494" },
  "Total Orders": { integerValue: "2" },
};

let calls;
beforeEach(() => {
  process.env.FIREBASE_PROJECT_ID = "p";
  mocks.verifyAdminPermission.mockReset();
  mocks.verifyAdminPermission.mockResolvedValue({ ok: true, uid: "owner-uid", role: "owner", status: 200 });
  calls = [];
  globalThis.fetch = vi.fn(async (url, options = {}) => {
    const href = String(url);
    calls.push({ href, method: options.method || "GET", body: options.body ? JSON.parse(options.body) : null });
    if (href.includes(":commit")) {
      // Firestore: شرط updateTime مش مطابق
      return new Response(
        JSON.stringify({ error: { code: 400, status: "FAILED_PRECONDITION", message: "the stored version does not match" } }),
        { status: 400 },
      );
    }
    if (href.includes("/documents/Customers/") && (options.method || "GET") === "GET") {
      return new Response(JSON.stringify({
        name: DOC_PATH,
        fields: CUSTOMER_FIELDS,
        updateTime: "2026-12-28T05:00:00.000000Z",
      }), { status: 200 });
    }
    if (href.includes("/documents/Customers")) {
      // listAll
      return new Response(JSON.stringify({
        documents: [{ name: DOC_PATH, fields: CUSTOMER_FIELDS, updateTime: "2026-12-28T05:00:00.000000Z" }],
      }), { status: 200 });
    }
    return new Response("{}", { status: 200 });
  });
});

const request = () => new Request(`https://windeg.com/api/admin/customers/${encodeURIComponent(EMAIL)}/delete`, {
  method: "POST",
  headers: { "Content-Type": "application/json", authorization: "Bearer t" },
  body: JSON.stringify({ identifier: EMAIL }),
});

describe("حذف عميل — شرط النسخة من الطلب لـFirestore", () => {
  it("answers 409 customer_changed (not 503) and commits nothing when Firestore rejects the precondition", async () => {
    const res = await DELETE_CUSTOMER(request(), { params: Promise.resolve({ id: EMAIL }) });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error).toBe("customer_changed");

    const commits = calls.filter((call) => call.href.includes(":commit"));
    expect(commits).toHaveLength(1);
    const writes = commits[0].body.writes;
    // الحذف + صف التدقيق في دفعة واحدة، والحذف مشروط بنسخة القراءة
    expect(writes).toHaveLength(2);
    expect(writes[0]).toEqual({
      delete: DOC_PATH,
      currentDocument: { updateTime: "2026-12-28T05:00:00.000000Z" },
    });
    expect(writes[1].update.name).toContain("/documents/WindAdminAudit/");
    // الدفعة اتقدمت مرة واحدة بس، واترفضت: مفيش إعادة محاولة ولا كتابة تانية
    expect(calls.filter((call) => call.href.includes(":commit"))).toHaveLength(1);
  });
});
