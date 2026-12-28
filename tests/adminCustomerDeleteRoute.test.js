// POST /api/admin/customers/[id]/delete
// الحرّاس: جلسة أدمن (401)، موظف فعّال (403)، المالك فقط (403 owner_only)،
// عميل واحد بلا حذف جماعي، معرّف مطابق، مستند موجود ووحيد. الحذف = مستند
// العميل فقط + صف تدقيق، في commit واحد. الطلبات ما بتتلمسش.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyAdminPermission: vi.fn(),
  get: vi.fn(),
  query: vi.fn(),
  listAll: vi.fn(),
  commit: vi.fn(),
}));

vi.mock("@/lib/verifyAdminIdToken", () => ({
  verifyAdminPermission: mocks.verifyAdminPermission,
}));
vi.mock("@/lib/adminWriteStore", () => ({
  adminWriteStore: {
    get: mocks.get,
    query: mocks.query,
    listAll: mocks.listAll,
    commit: mocks.commit,
  },
}));

import { POST as DELETE_CUSTOMER } from "@/app/api/admin/customers/[id]/delete/route";
import { AUDIT_COLLECTION } from "@/lib/adminWrites";

const OWNER = { ok: true, uid: "owner-uid", role: "owner", status: 200 };
const STAFF_ADMIN = { ok: true, uid: "staff-1", role: "admin", status: 200 };
const UNAUTH = { ok: false, reason: "missing_bearer_token", status: 401 };
const NON_ADMIN = { ok: false, reason: "not_staff", status: 403 };

const EMAIL = "windegp@gmail.com";
const PHONE = "01055351494";

const CUSTOMER = {
  Email: EMAIL, Phone: PHONE, "First Name": "Islam", "Last Name": "A",
  "Total Orders": 2, "Total Spent": 1500, data_source: "WIND_Web",
};

function call(id, body, rawBody) {
  return DELETE_CUSTOMER(
    new Request(`https://windeg.com/api/admin/customers/${encodeURIComponent(id)}/delete`, {
      method: "POST",
      headers: { "Content-Type": "application/json", authorization: "Bearer t" },
      body: rawBody !== undefined ? rawBody : JSON.stringify(body ?? {}),
    }),
    { params: Promise.resolve({ id }) },
  );
}

beforeEach(() => {
  Object.values(mocks).forEach((fn) => fn.mockReset());
  mocks.verifyAdminPermission.mockResolvedValue(OWNER);
  mocks.commit.mockResolvedValue({});
  mocks.query.mockResolvedValue([]);
  mocks.listAll.mockResolvedValue({ documents: [], truncated: false });
  mocks.get.mockImplementation(async (_collection, id) =>
    (id === EMAIL ? { data: CUSTOMER, version: "v1" } : null));
});

describe("POST /api/admin/customers/[id]/delete — الحرّاس", () => {
  it("rejects an unauthenticated caller (401) and writes nothing", async () => {
    mocks.verifyAdminPermission.mockResolvedValue(UNAUTH);
    const res = await call(EMAIL, { identifier: EMAIL });
    expect(res.status).toBe(401);
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("rejects a non-admin (403) and writes nothing", async () => {
    mocks.verifyAdminPermission.mockResolvedValue(NON_ADMIN);
    const res = await call(EMAIL, { identifier: EMAIL });
    expect(res.status).toBe(403);
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("refuses an admin who is not the owner (403 owner_only)", async () => {
    mocks.verifyAdminPermission.mockResolvedValue(STAFF_ADMIN);
    const res = await call(EMAIL, { identifier: EMAIL });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("owner_only");
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("refuses any bulk shape (400 bulk_not_supported)", async () => {
    const res = await call(EMAIL, { identifier: EMAIL, ids: [EMAIL, "b@x.com"] });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("bulk_not_supported");
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("requires the request to name the customer (400 identifier_required)", async () => {
    const res = await call(EMAIL, {});
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("identifier_required");
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("rejects a body that is not JSON (400 invalid_body)", async () => {
    const res = await call(EMAIL, undefined, "not-json");
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("invalid_body");
    expect(mocks.commit).not.toHaveBeenCalled();
  });
});

describe("POST /api/admin/customers/[id]/delete — الرفض على البيانات", () => {
  it("answers 404 when the id does not resolve to a document", async () => {
    const res = await call("ghost@x.com", { identifier: "ghost@x.com" });
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("customer_not_found");
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("refuses when the identifier does not match the document (409)", async () => {
    const res = await call(EMAIL, { identifier: "someone-else@x.com" });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("identifier_mismatch");
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("refuses when the same email resolves to a second document (409)", async () => {
    mocks.listAll.mockResolvedValue({
      documents: [
        { id: EMAIL, data: CUSTOMER },
        { id: "dup@x.com", data: { email: "WINDEGP@gmail.com" } },
      ],
      truncated: false,
    });
    const res = await call(EMAIL, { identifier: EMAIL });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("ambiguous_customer_documents");
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("refuses when the duplicate scan is incomplete (409 duplicate_check_incomplete)", async () => {
    mocks.listAll.mockResolvedValue({ documents: [{ id: EMAIL, data: CUSTOMER }], truncated: true });
    const res = await call(EMAIL, { identifier: EMAIL });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("duplicate_check_incomplete");
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("answers 409 customer_changed when the document changed under the read", async () => {
    mocks.commit.mockRejectedValue(Object.assign(new Error("conflict"), { code: "ORDER_WRITE_CONFLICT" }));
    const res = await call(EMAIL, { identifier: EMAIL });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("customer_changed");
  });
});

describe("POST /api/admin/customers/[id]/delete — الحذف", () => {
  it("deletes exactly one document, keeps orders, and writes the audit row", async () => {
    const res = await call(EMAIL, { identifier: PHONE });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.customerId).toBe(EMAIL);
    expect(body.identifierType).toBe("phone");
    expect(body.ordersOnDocument).toBe(2);

    expect(mocks.commit).toHaveBeenCalledTimes(1);
    const writes = mocks.commit.mock.calls[0][0];
    // كتابتين بالضبط: حذف المستند + صف التدقيق
    expect(writes).toHaveLength(2);
    expect(writes).toContainEqual({ collection: "Customers", id: EMAIL, delete: true, version: "v1" });
    const audit = writes.find((w) => w.collection === AUDIT_COLLECTION);
    expect(audit.data).toMatchObject({
      action: "customer_delete",
      customerId: EMAIL,
      identifier: PHONE,
      identifierType: "phone",
      adminUid: "owner-uid",
      adminRole: "owner",
    });
    expect(typeof audit.data.at).toBe("string");
    expect(typeof audit.data.atMs).toBe("number");
    // مفيش أي كتابة على الطلبات ولا الإحصائيات ولا الشحن
    const collections = new Set(writes.map((w) => w.collection));
    expect(collections.has("Orders")).toBe(false);
    expect(collections.has("settings")).toBe(false);
  });

  it("accepts the email as the identifier and reports it back", async () => {
    const res = await call(EMAIL, { identifier: "WINDEGP@gmail.com" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.identifierType).toBe("email");
    expect(body.identifier).toBe("WINDEGP@gmail.com");
  });
});
