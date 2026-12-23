// Tests for GET /api/admin/orders — staff order list through the server.
// serverOrderStore is mocked; permission checks go through
// verifyAdminPermission, mocked here.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyAdminPermission: vi.fn(),
  query: vi.fn(),
  get: vi.fn(),
}));

vi.mock("@/lib/verifyAdminIdToken", () => ({
  verifyAdminPermission: mocks.verifyAdminPermission,
}));
vi.mock("@/lib/serverOrderStore", () => ({
  serverOrderStore: { query: mocks.query, get: mocks.get },
}));

import { GET } from "@/app/api/admin/orders/route";

const ORDERS_AUTH = { ok: true, uid: "staff-1", role: "orders", status: 200 };

const call = (qs = "") =>
  GET(new Request(`https://windeg.com/api/admin/orders${qs}`, { method: "GET" }));

describe("GET /api/admin/orders", () => {
  beforeEach(() => {
    mocks.verifyAdminPermission.mockReset();
    mocks.query.mockReset();
    mocks.get.mockReset();
    mocks.get.mockResolvedValue(null);
    mocks.verifyAdminPermission.mockResolvedValue(ORDERS_AUTH);
    mocks.query.mockResolvedValue([
      { id: "o1", data: { Name: "#1001", "Created at": "2026-11-28 10:00:00", data_source: "WIND_Web" } },
      { id: "o2", data: { Name: "#1002", "Created at": "2026-11-27 09:00:00", data_source: "WIND_Web" } },
    ]);
  });

  it("rejects unauthenticated requests (401) without querying", async () => {
    mocks.verifyAdminPermission.mockResolvedValue({
      ok: false, reason: "missing_bearer_token", status: 401,
    });
    const res = await call("?tab=wind");
    expect(res.status).toBe(401);
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it("rejects a role without orders.view (403) without querying", async () => {
    mocks.verifyAdminPermission.mockResolvedValue({
      ok: false, reason: "forbidden_missing_permission", status: 403,
    });
    const res = await call("?tab=wind");
    expect(res.status).toBe(403);
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it("lists wind orders ordered by Created at desc with limit+offset", async () => {
    const res = await call("?tab=wind&limit=20&offset=0");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.orders).toHaveLength(2);
    expect(body.orders[0]).toMatchObject({ id: "o1", Name: "#1001" });
    expect(body.hasMore).toBe(false);
    expect(body.nextOffset).toBe(2);
    expect(mocks.query).toHaveBeenCalledWith("Orders", {
      filters: [{ field: "data_source", op: "EQUAL", value: "WIND_Web" }],
      orderBy: { field: "Created at", direction: "DESCENDING" },
      limit: 20,
      offset: 0,
    });
  });

  it("passes through offset for load-more paging", async () => {
    await call("?tab=shopify&limit=20&offset=20");
    expect(mocks.query).toHaveBeenCalledWith("Orders", expect.objectContaining({
      filters: [{ field: "data_source", op: "EQUAL", value: "Shopify_Import" }],
      offset: 20,
    }));
  });

  it("uses cursor paging (no offset) and returns nextCursor", async () => {
    mocks.query.mockResolvedValue(
      Array.from({ length: 20 }, (_, i) => ({ id: `o${i}`, data: { "Created at": `2026-11-28 10:00:${String(59 - i).padStart(2, "0")}` } })),
    );
    const body = await (await call("?tab=wind&limit=20&afterCreated=2026-11-28%2011:00:00&afterId=oX")).json();
    expect(mocks.query).toHaveBeenCalledWith("Orders", {
      filters: [{ field: "data_source", op: "EQUAL", value: "WIND_Web" }],
      orderBy: { field: "Created at", direction: "DESCENDING" },
      limit: 20,
      startAfter: { value: "2026-11-28 11:00:00", id: "oX" },
    });
    expect(body.hasMore).toBe(true);
    expect(body.nextCursor).toEqual({ afterCreated: "2026-11-28 10:00:40", afterId: "o19" });
  });

  it("omits the data_source filter for the all/abandoned tabs", async () => {
    await call("?tab=all&limit=20&offset=0");
    expect(mocks.query).toHaveBeenCalledWith("Orders", expect.objectContaining({
      orderBy: { field: "Created at", direction: "DESCENDING" },
    }));
    expect(mocks.query.mock.calls[0][1].filters).toBeUndefined();
  });

  it("reports hasMore when a full page comes back", async () => {
    mocks.query.mockResolvedValue(
      Array.from({ length: 20 }, (_, i) => ({ id: `o${i}`, data: {} })),
    );
    const body = await (await call("?tab=wind&limit=20&offset=0")).json();
    expect(body.hasMore).toBe(true);
    expect(body.nextOffset).toBe(20);
  });

  it("looks up all of a customer's orders by email (delete guard needs every row)", async () => {
    mocks.query.mockResolvedValue([{ id: "o9", data: { Email: "a@example.com" } }]);
    const res = await call("?email= A@Example.com ");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.orders).toEqual([{ id: "o9", Email: "a@example.com" }]);
    expect(mocks.query).toHaveBeenCalledWith("Orders", {
      filters: [{ field: "Email", op: "EQUAL", value: "a@example.com" }],
      limit: 50,
    });
    expect(body.hasMore).toBe(false);
  });

  it("caps the customer order search and flags hasMore", async () => {
    mocks.query.mockResolvedValue(
      Array.from({ length: 200 }, (_, i) => ({ id: `o${i}`, data: {} })),
    );
    const body = await (await call("?phone=01012345678&limit=200")).json();
    expect(mocks.query).toHaveBeenCalledWith("Orders", {
      filters: [{ field: "Phone", op: "EQUAL", value: "01012345678" }],
      limit: 200,
    });
    expect(body.hasMore).toBe(true);
  });

  it("returns 500 orders_list_failed when the store fails", async () => {
    mocks.query.mockRejectedValue(new Error("boom"));
    const res = await call("?tab=wind");
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("orders_list_failed");
  });
});

describe("السلات المتروكة المؤجّلة: ما صار طلبًا لا يُعرض كسلة متروكة", () => {
  const DRAFT = (id, attemptOrderId) => ({
    id, data: { Name: id, "Financial Status": "abandoned", attemptOrderId, "Created at": "2026-12-22 10:00:00", data_source: "WIND_Web" },
  });

  beforeEach(() => {
    mocks.verifyAdminPermission.mockResolvedValue(ORDERS_AUTH);
    mocks.get.mockReset();
  });

  it("مسودة صار طلبها الحقيقي موجودًا تُخفى", async () => {
    mocks.query.mockResolvedValue([DRAFT("WIND-A-1", "WIND-D-1")]);
    mocks.get.mockResolvedValue({ data: { "Financial Status": "confirmed" }, version: "v1" });
    const body = await (await call("?tab=abandoned")).json();
    expect(body.orders).toEqual([]);
    expect(mocks.get).toHaveBeenCalledWith("Orders", "WIND-D-1");
  });

  it("مسودة بلا طلب حقيقي تبقى ظاهرة", async () => {
    mocks.query.mockResolvedValue([DRAFT("WIND-A-1", "WIND-D-1")]);
    mocks.get.mockResolvedValue(null);
    const body = await (await call("?tab=abandoned")).json();
    expect(body.orders.map((o) => o.id)).toEqual(["WIND-A-1"]);
  });

  it("محاولة ما زالت مسودة لا تُخفي شيئًا", async () => {
    mocks.query.mockResolvedValue([DRAFT("WIND-A-1", "WIND-D-1")]);
    mocks.get.mockResolvedValue({ data: { "Financial Status": "abandoned" }, version: "v1" });
    const body = await (await call("?tab=abandoned")).json();
    expect(body.orders.map((o) => o.id)).toEqual(["WIND-A-1"]);
  });

  it("فشل قراءة المحاولة يُبقي الصف ظاهرًا", async () => {
    mocks.query.mockResolvedValue([DRAFT("WIND-A-1", "WIND-D-1")]);
    mocks.get.mockRejectedValue(new Error("down"));
    const body = await (await call("?tab=abandoned")).json();
    expect(body.orders.map((o) => o.id)).toEqual(["WIND-A-1"]);
  });

  it("طلب عادي بلا attemptOrderId لا يُقرأ له شيء", async () => {
    mocks.query.mockResolvedValue([{ id: "o1", data: { "Financial Status": "pending", "Created at": "2026-12-22 10:00:00" } }]);
    const body = await (await call("?tab=wind")).json();
    expect(body.orders.map((o) => o.id)).toEqual(["o1"]);
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it("حدود الترقيم تبقى من الصفوف الخام بعد التصفية", async () => {
    mocks.query.mockResolvedValue([DRAFT("WIND-A-1", "WIND-D-1"), DRAFT("WIND-A-2", "WIND-D-2")]);
    mocks.get.mockResolvedValue({ data: { "Financial Status": "confirmed" } });
    const body = await (await call("?tab=abandoned&limit=2")).json();
    expect(body.orders).toEqual([]);
    expect(body.hasMore).toBe(true);
    expect(body.nextCursor).toEqual({ afterCreated: "2026-12-22 10:00:00", afterId: "WIND-A-2" });
  });
});

describe("تبويب طلبات الموقع: الطلبات الحقيقية فقط", () => {
  beforeEach(() => {
    mocks.verifyAdminPermission.mockResolvedValue(ORDERS_AUTH);
    mocks.get.mockResolvedValue(null);
  });

  it("مسودة محوَّلة تُستبعَد من «wind» ويبقى الطلب الحقيقي", async () => {
    mocks.query.mockResolvedValue([
      { id: "WIND-D-1", data: { Name: "WIND-D-1", "Financial Status": "pending", data_source: "WIND_Web", "Order Number": 1863, Total: 1660, "Created at": "2026-12-23 17:00:00" } },
      { id: "WIND-A-1", data: { Name: "WIND-A-c368037a", "Financial Status": "converted", data_source: "WIND_Web", attemptOrderId: "WIND-D-1", Total: 1660, "Created at": "2026-12-23 16:58:00" } },
    ]);
    const body = await (await call("?tab=wind")).json();
    expect(body.orders.map((o) => o.id)).toEqual(["WIND-D-1"]);
    expect(body.orders[0]["Order Number"]).toBe(1863);
  });

  it("مسودة متروكة تُستبعَد كذلك، وحدود الترقيم تبقى من الصفوف الخام", async () => {
    mocks.query.mockResolvedValue([
      { id: "WIND-A-1", data: { Name: "WIND-A-1", "Financial Status": "abandoned", data_source: "WIND_Web", "Created at": "2026-12-23 16:58:00" } },
      { id: "WIND-D-2", data: { Name: "WIND-D-2", "Financial Status": "pending", data_source: "WIND_Web", "Created at": "2026-12-23 17:00:00" } },
    ]);
    const body = await (await call("?tab=wind&limit=2")).json();
    expect(body.orders.map((o) => o.id)).toEqual(["WIND-D-2"]);
    expect(body.hasMore).toBe(true);
    expect(body.nextCursor).toEqual({ afterCreated: "2026-12-23 17:00:00", afterId: "WIND-D-2" });
  });
});
