// Tests for the admin customer routes:
//   POST /api/admin/customers/backfill     (fixOldData, customers.edit)
//   POST /api/admin/customers/bulk-delete  (owner only)
//   GET  /api/admin/customers/[id]         (detail: customer + orders, customers.view)
// verifyAdminPermission is mocked (RBAC lives in lib/verifyAdminIdToken + lib/rbac);
// the store is a fake so no network is touched.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyAdminPermission: vi.fn(),
  get: vi.fn(),
  getData: vi.fn(),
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
vi.mock("@/lib/serverOrderStore", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, serverOrderStore: { getData: mocks.getData, query: mocks.query } };
});

import { POST as BACKFILL } from "@/app/api/admin/customers/backfill/route";
import { POST as BULK_DELETE } from "@/app/api/admin/customers/bulk-delete/route";
import { GET as DETAIL } from "@/app/api/admin/customers/[id]/route";

const OWNER = { ok: true, uid: "owner-uid", role: "owner", status: 200 };
const STAFF = { ok: true, uid: "staff-1", role: "admin", status: 200 };
const UNAUTH = { ok: false, reason: "missing_bearer_token", status: 401 };
const NON_ADMIN = { ok: false, reason: "not_staff", status: 403 };

const post = (path, body) =>
  new Request(`https://windeg.com${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", authorization: "Bearer t" },
    body: JSON.stringify(body ?? {}),
  });

const detail = (id) =>
  DETAIL(
    new Request(`https://windeg.com/api/admin/customers/${id}`, {
      headers: { authorization: "Bearer t" },
    }),
    { params: Promise.resolve({ id }) },
  );

beforeEach(() => {
  Object.values(mocks).forEach((fn) => fn.mockReset());
  mocks.verifyAdminPermission.mockResolvedValue(STAFF);
  mocks.commit.mockResolvedValue({});
  mocks.query.mockResolvedValue([]);
  mocks.getData.mockResolvedValue(null);
  mocks.listAll.mockResolvedValue({ documents: [], truncated: false });
});

describe("POST /api/admin/customers/backfill", () => {
  it("rejects an unauthenticated caller (401)", async () => {
    mocks.verifyAdminPermission.mockResolvedValue(UNAUTH);
    const res = await BACKFILL(post("/api/admin/customers/backfill"));
    expect(res.status).toBe(401);
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("rejects a non-admin (403)", async () => {
    mocks.verifyAdminPermission.mockResolvedValue(NON_ADMIN);
    const res = await BACKFILL(post("/api/admin/customers/backfill"));
    expect(res.status).toBe(403);
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("patches only the stale customers and reports the count", async () => {
    mocks.listAll.mockResolvedValue({
      documents: [
        { id: "a@x.com", data: { data_source: "WIND_Web", last_active: "2026-01-01 00:00:00" } },
        { id: "b@x.com", data: { data_source: "Shopify_Import" } },
        { id: "c@x.com", data: { data_source: "WIND_Web" } },
      ],
      truncated: false,
    });
    const res = await BACKFILL(post("/api/admin/customers/backfill"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, updated: 2 });
    const [writes] = mocks.commit.mock.calls[0];
    expect(writes.map((w) => w.id)).toEqual(["b@x.com", "c@x.com"]);
    expect(writes[0].data).toEqual({ last_active: "2024-01-01 00:00:00", data_source: "Shopify_Import" });
    expect(writes[1].data).toEqual({ last_active: "2024-01-01 00:00:00", data_source: "WIND_Web" });
  });
});

describe("POST /api/admin/customers/bulk-delete", () => {
  it("rejects an unauthenticated caller (401)", async () => {
    mocks.verifyAdminPermission.mockResolvedValue(UNAUTH);
    const res = await BULK_DELETE(post("/api/admin/customers/bulk-delete", { ids: ["a@x.com"] }));
    expect(res.status).toBe(401);
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("rejects a non-admin (403)", async () => {
    mocks.verifyAdminPermission.mockResolvedValue(NON_ADMIN);
    const res = await BULK_DELETE(post("/api/admin/customers/bulk-delete", { ids: ["a@x.com"] }));
    expect(res.status).toBe(403);
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("refuses an admin who is not the owner (403 owner_only)", async () => {
    const res = await BULK_DELETE(post("/api/admin/customers/bulk-delete", { ids: ["a@x.com"] }));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("owner_only");
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("deletes a customer with no real orders, drafts included, and skips one who has orders", async () => {
    mocks.verifyAdminPermission.mockResolvedValue(OWNER);
    mocks.get.mockImplementation(async (_collection, id) => {
      if (id === "a@x.com") return { data: { Email: "a@x.com", Phone: "01000000000" }, version: "v1" };
      if (id === "b@x.com") return { data: { Email: "b@x.com", "Total Orders": 3 }, version: "v1" };
      return null;
    });
    mocks.query.mockImplementation(async (_collection, { filters }) => {
      if (filters?.[0]?.value === "a@x.com") {
        return [{ id: "DRAFT-a", data: { "Financial Status": "abandoned", Total: 100 } }];
      }
      if (filters?.[0]?.value === "01000000000") return [];
      return [{ id: "WIND-9", data: { "Financial Status": "paid", Total: 700 } }];
    });

    const res = await BULK_DELETE(post("/api/admin/customers/bulk-delete", { ids: ["a@x.com", "b@x.com"] }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.deletedIds).toEqual(["a@x.com"]);
    expect(body.skipped).toEqual([{ id: "b@x.com", reason: "has_orders" }]);

    const allWrites = mocks.commit.mock.calls.flatMap(([writes]) => writes);
    expect(allWrites).toContainEqual({ collection: "Orders", id: "DRAFT-a@x.com", delete: true });
    expect(allWrites).toContainEqual({ collection: "Orders", id: "DRAFT-01000000000", delete: true });
    expect(allWrites).toContainEqual({ collection: "Orders", id: "DRAFT-a", delete: true });
    expect(allWrites).toContainEqual({ collection: "Customers", id: "a@x.com", delete: true });
    expect(allWrites.some((w) => w.id === "b@x.com")).toBe(false);
  });

  it("skips a customer whose orders could not be read (orders_unknown)", async () => {
    mocks.verifyAdminPermission.mockResolvedValue(OWNER);
    mocks.get.mockResolvedValue({ data: { Email: "a@x.com" }, version: "v1" });
    mocks.query.mockRejectedValue(new Error("store down"));
    const res = await BULK_DELETE(post("/api/admin/customers/bulk-delete", { ids: ["a@x.com"] }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.skipped).toEqual([{ id: "a@x.com", reason: "orders_unknown" }]);
    expect(mocks.commit).not.toHaveBeenCalled();
  });
});

describe("GET /api/admin/customers/[id]", () => {
  it("rejects an unauthenticated caller (401)", async () => {
    mocks.verifyAdminPermission.mockResolvedValue(UNAUTH);
    const res = await detail("a@x.com");
    expect(res.status).toBe(401);
  });

  it("rejects a non-admin (403)", async () => {
    mocks.verifyAdminPermission.mockResolvedValue(NON_ADMIN);
    const res = await detail("a@x.com");
    expect(res.status).toBe(403);
  });

  it("returns the customer and their orders for a staff account", async () => {
    mocks.getData.mockResolvedValue({ Email: "a@x.com", "First Name": "A" });
    mocks.query.mockResolvedValue([{ id: "WIND-1", data: { Total: 500, Email: "a@x.com" } }]);
    const res = await detail("a@x.com");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.customer.Email).toBe("a@x.com");
    expect(body.orders).toEqual([{ id: "WIND-1", Total: 500, Email: "a@x.com" }]);
  });

  it("answers 404 when the customer does not exist", async () => {
    const res = await detail("missing@x.com");
    expect(res.status).toBe(404);
  });
});
