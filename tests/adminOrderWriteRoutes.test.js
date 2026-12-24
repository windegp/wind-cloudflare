// Tests for the admin order write routes:
//   PATCH /api/admin/orders/[id]        (fulfilment, payment, WhatsApp timestamps)
//   POST  /api/admin/orders/bulk-delete (orders + counters in one commit, owner only)
// verifyAdminPermission is mocked (RBAC lives in lib/verifyAdminIdToken + lib/rbac);
// the write store is a fake so no network is touched.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyAdminPermission: vi.fn(),
  get: vi.fn(),
  commit: vi.fn(),
}));

vi.mock("@/lib/verifyAdminIdToken", () => ({
  verifyAdminPermission: mocks.verifyAdminPermission,
}));
vi.mock("@/lib/adminWriteStore", () => ({
  adminWriteStore: { get: mocks.get, commit: mocks.commit },
}));

import { PATCH } from "@/app/api/admin/orders/[id]/route";
import { POST as BULK_DELETE } from "@/app/api/admin/orders/bulk-delete/route";

const OWNER = { ok: true, uid: "owner-uid", role: "owner", status: 200 };
const STAFF = { ok: true, uid: "staff-1", role: "admin", status: 200 };
const VIEWER = { ok: false, reason: "forbidden_missing_permission", status: 403 };

const ctx = (id) => ({ params: Promise.resolve({ id }) });

const patch = (id, body) =>
  PATCH(
    new Request(`https://windeg.com/api/admin/orders/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", authorization: "Bearer t" },
      body: JSON.stringify(body),
    }),
    ctx(id),
  );

const bulkDelete = (body) =>
  BULK_DELETE(
    new Request("https://windeg.com/api/admin/orders/bulk-delete", {
      method: "POST",
      headers: { "Content-Type": "application/json", authorization: "Bearer t" },
      body: JSON.stringify(body),
    }),
  );

const codOrder = {
  data: { "Financial Status": "pending", "Payment Method": "cod", Total: 500, "Fulfillment Status": "unfulfilled" },
  version: "v1",
};

beforeEach(() => {
  mocks.verifyAdminPermission.mockReset();
  mocks.get.mockReset();
  mocks.commit.mockReset();
  mocks.verifyAdminPermission.mockResolvedValue(STAFF);
  mocks.get.mockResolvedValue(codOrder);
  mocks.commit.mockResolvedValue({});
});

describe("PATCH /api/admin/orders/[id]", () => {
  it("rejects an unauthenticated caller (401) without writing", async () => {
    mocks.verifyAdminPermission.mockResolvedValue({ ok: false, reason: "missing_bearer_token", status: 401 });
    const res = await patch("WIND-1", { action: "fulfillment", value: "shipped" });
    expect(res.status).toBe(401);
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("rejects a signed-in non-admin (403) without writing", async () => {
    mocks.verifyAdminPermission.mockResolvedValue({ ok: false, reason: "not_staff", status: 403 });
    const res = await patch("WIND-1", { action: "fulfillment", value: "shipped" });
    expect(res.status).toBe(403);
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("rejects a role without orders.edit (403)", async () => {
    mocks.verifyAdminPermission.mockResolvedValue(VIEWER);
    const res = await patch("WIND-1", { action: "fulfillment", value: "shipped" });
    expect(res.status).toBe(403);
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("writes the fulfilment status and an audit entry naming the admin", async () => {
    const res = await patch("WIND-1", { action: "fulfillment", value: "shipped" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.patch["Fulfillment Status"]).toBe("shipped");
    expect(body.patch["Status Updated At"]).toBeTruthy();

    const [writes] = mocks.commit.mock.calls[0];
    const orderWrite = writes.find((w) => w.collection === "Orders");
    const auditWrite = writes.find((w) => w.collection === "WindAdminAudit");
    expect(orderWrite.data["Fulfillment Status"]).toBe("shipped");
    expect(auditWrite.data).toMatchObject({
      action: "fulfillment",
      orderId: "WIND-1",
      field: "Fulfillment Status",
      from: "unfulfilled",
      to: "shipped",
      adminUid: "staff-1",
      adminRole: "admin",
    });
    expect(auditWrite.data.at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  });

  it("records a payment change with from/to in the audit entry", async () => {
    const res = await patch("WIND-1", { action: "payment", value: "paid" });
    expect(res.status).toBe(200);
    const [writes] = mocks.commit.mock.calls[0];
    const auditWrite = writes.find((w) => w.collection === "WindAdminAudit");
    expect(auditWrite.data).toMatchObject({ action: "payment", field: "Financial Status", from: "pending", to: "paid" });
  });

  it("refuses a manual payment change on a card order (409)", async () => {
    mocks.get.mockResolvedValue({ data: { "Financial Status": "paid", "Payment Method": "card" }, version: "v1" });
    const res = await patch("WIND-1", { action: "payment", value: "refunded" });
    expect(res.status).toBe(409);
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("refuses an unknown status value (400)", async () => {
    const res = await patch("WIND-1", { action: "fulfillment", value: "teleported" });
    expect(res.status).toBe(400);
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("answers 404 for a missing order", async () => {
    mocks.get.mockResolvedValue(null);
    const res = await patch("WIND-404", { action: "fulfillment", value: "shipped" });
    expect(res.status).toBe(404);
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("writes a WhatsApp timestamp without an audit entry", async () => {
    const res = await patch("WIND-1", { action: "whatsapp_recovery" });
    expect(res.status).toBe(200);
    const [writes] = mocks.commit.mock.calls[0];
    expect(writes).toHaveLength(1);
    expect(writes[0].data["WhatsApp Recovery Sent At"]).toBeTruthy();
  });
});

describe("POST /api/admin/orders/bulk-delete", () => {
  it("rejects an unauthenticated caller (401)", async () => {
    mocks.verifyAdminPermission.mockResolvedValue({ ok: false, reason: "missing_bearer_token", status: 401 });
    const res = await bulkDelete({ ids: ["WIND-1"] });
    expect(res.status).toBe(401);
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("rejects a non-admin (403)", async () => {
    mocks.verifyAdminPermission.mockResolvedValue({ ok: false, reason: "not_staff", status: 403 });
    const res = await bulkDelete({ ids: ["WIND-1"] });
    expect(res.status).toBe(403);
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("refuses an admin who is not the owner (403 owner_only)", async () => {
    mocks.verifyAdminPermission.mockResolvedValue(STAFF);
    const res = await bulkDelete({ ids: ["WIND-1"] });
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toBe("owner_only");
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("deletes orders and updates the counters in the same commit", async () => {
    mocks.verifyAdminPermission.mockResolvedValue(OWNER);
    mocks.get.mockImplementation(async (_collection, id) => {
      if (id === "WIND-1") return { data: { "Financial Status": "paid", Total: 500 }, version: "v1" };
      if (id === "WIND-2") return { data: { "Financial Status": "abandoned", Total: 900 }, version: "v1" };
      return null;
    });
    const res = await bulkDelete({ ids: ["WIND-1", "WIND-2", "WIND-3"] });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.deleted).toBe(2);
    expect(body.counters).toEqual({ orders: 1, sales: 500 });

    expect(mocks.commit).toHaveBeenCalledTimes(1);
    const [writes] = mocks.commit.mock.calls[0];
    expect(writes.filter((w) => w.delete)).toHaveLength(2);
    const counters = writes.find((w) => w.collection === "settings");
    expect(counters.transform).toEqual([
      { fieldPath: "counters.orders", increment: -1 },
      { fieldPath: "counters.sales", increment: -500 },
    ]);
  });

  it("rejects an empty id list (400)", async () => {
    mocks.verifyAdminPermission.mockResolvedValue(OWNER);
    const res = await bulkDelete({ ids: [] });
    expect(res.status).toBe(400);
    expect(mocks.commit).not.toHaveBeenCalled();
  });
});
