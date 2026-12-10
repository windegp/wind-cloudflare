// Tests for GET + DELETE /api/admin/whatsapp/replies. Auth, the
// Firestore admin list/delete and the order-store query are mocked;
// the permission gate, conversation building and validation run
// for real.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyAdminPermission: vi.fn(),
  firestoreAdminList: vi.fn(),
  firestoreAdminListAll: vi.fn(),
  firestoreAdminDelete: vi.fn(),
  serverOrderStoreQuery: vi.fn(),
}));

vi.mock("@/lib/verifyAdminIdToken", () => ({
  verifyAdminPermission: mocks.verifyAdminPermission,
}));

vi.mock("@/lib/firestoreAdmin", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    firestoreAdminList: mocks.firestoreAdminList,
    firestoreAdminListAll: mocks.firestoreAdminListAll,
    firestoreAdminDelete: mocks.firestoreAdminDelete,
  };
});

vi.mock("@/lib/serverOrderStore", () => ({
  serverOrderStore: { query: mocks.serverOrderStoreQuery },
}));

import { DELETE, GET } from "@/app/api/admin/whatsapp/replies/route";

const AUTH = { ok: true, uid: "staff-1", role: "admin", status: 200 };
const URL = "https://www.windeg.com/api/admin/whatsapp/replies";

function replyDoc(id, receivedAt, extra = {}) {
  return {
    name: `projects/wind-reviews/databases/(default)/documents/whatsappReplies/${id}`,
    fields: {
      id: { stringValue: id },
      from: { stringValue: "201055351494" },
      receivedAt: { stringValue: receivedAt },
      type: { stringValue: "button" },
      buttonText: { stringValue: "Confirm" },
      buttonId: { stringValue: "Confirm" },
      intent: { stringValue: "confirm" },
      contextId: { stringValue: "wamid.sent1" },
      ...extra,
    },
  };
}

function statusDoc(id, receivedAt, extra = {}) {
  return {
    name: `projects/wind-reviews/databases/(default)/documents/whatsappStatuses/${id}`,
    fields: {
      id: { stringValue: id },
      status: { stringValue: "read" },
      to: { stringValue: "201055351494" },
      receivedAt: { stringValue: receivedAt },
      ...extra,
    },
  };
}

function sentDoc(id, conversationId, text) {
  return {
    name: `projects/wind-reviews/databases/(default)/documents/whatsappSent/${id}`,
    fields: {
      id: { stringValue: id },
      conversationId: { stringValue: conversationId },
      to: { stringValue: "201055351494" },
      text: { stringValue: text },
      sentAt: { stringValue: "2026-12-08T12:30:00.000Z" },
      sentBy: { stringValue: "staff-1" },
    },
  };
}

function get() {
  return GET(new Request(URL));
}

function del(body) {
  return DELETE(
    new Request(URL, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  mocks.verifyAdminPermission.mockResolvedValue(AUTH);
  mocks.verifyAdminPermission.mockClear();
  mocks.firestoreAdminList.mockClear();
  mocks.firestoreAdminDelete.mockClear();
  mocks.serverOrderStoreQuery.mockClear();
  mocks.firestoreAdminList.mockImplementation((collection) =>
    Promise.resolve([]),
  );
  mocks.firestoreAdminListAll.mockClear();
  mocks.firestoreAdminListAll.mockResolvedValue({
    documents: [],
    truncated: false,
  });
  mocks.firestoreAdminDelete.mockResolvedValue(undefined);
  mocks.serverOrderStoreQuery.mockResolvedValue([]);
});

describe("GET /api/admin/whatsapp/replies", () => {
  it("requires the orders.view permission", async () => {
    mocks.verifyAdminPermission.mockResolvedValueOnce({
      ok: false,
      reason: "unauthorized",
      status: 401,
    });
    const res = await get();
    expect(res.status).toBe(401);
    expect(mocks.verifyAdminPermission).toHaveBeenCalledWith(
      expect.anything(),
      "orders.view",
    );
    expect(mocks.firestoreAdminList).not.toHaveBeenCalled();
  });

  it("returns 403 when the caller lacks the permission", async () => {
    mocks.verifyAdminPermission.mockResolvedValueOnce({
      ok: false,
      reason: "forbidden_missing_permission",
      status: 403,
    });
    expect((await get()).status).toBe(403);
  });

  it("returns enriched conversations newest first", async () => {
    mocks.firestoreAdminList.mockImplementation((collection) => {
      if (collection === "whatsappReplies")
        return Promise.resolve([
          replyDoc("wamid.old", "2026-12-08T10:00:00.000Z", {
            contextId: { stringValue: "wamid.sent-old" },
          }),
          replyDoc("wamid.new", "2026-12-08T12:00:00.000Z"),
        ]);
      if (collection === "whatsappStatuses")
        return Promise.resolve([
          statusDoc("wamid.sent1", "2026-12-08T11:00:00.000Z"),
        ]);
      return Promise.resolve([]);
    });
    mocks.serverOrderStoreQuery.mockResolvedValueOnce([
      {
        id: "order-1",
        data: {
          "Billing Name": "شيريهان محمد",
          Phone: "01055351494",
          "Order Number": 1003,
          Total: 742,
          "Payment Method": "cod",
          "Created at": "2026-12-08 21:39:00 +0200",
          lineItems: [],
        },
      },
    ]);
    const res = await get();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.conversations).toHaveLength(2);
    expect(body.conversations[0]).toMatchObject({
      id: "wamid.new",
      kind: "reply",
      customerName: "شيريهان محمد",
      intent: "confirm",
      status: "read",
    });
    expect(body.conversations[0].order).toMatchObject({
      label: "#1003",
      total: 742,
    });
    expect(body.conversations[1].id).toBe("wamid.old");
    expect(body.conversations[1].status).toBe(null);
    expect(mocks.firestoreAdminList).toHaveBeenCalledWith("whatsappReplies");
    expect(mocks.firestoreAdminList).toHaveBeenCalledWith("whatsappStatuses");
    expect(mocks.serverOrderStoreQuery).toHaveBeenCalledWith("Orders", {
      orderBy: { field: "Created at", direction: "DESCENDING" },
      limit: 100,
    });
  });

  it("adds a waiting card for an unanswered sent message", async () => {
    mocks.firestoreAdminList.mockImplementation((collection) => {
      if (collection === "whatsappStatuses")
        return Promise.resolve([
          statusDoc("wamid.sent2", "2026-12-09T10:00:00.000Z", {
            to: { stringValue: "201222222222" },
            status: { stringValue: "delivered" },
          }),
        ]);
      return Promise.resolve([]);
    });
    const body = await (await get()).json();
    expect(body.conversations).toHaveLength(1);
    expect(body.conversations[0]).toMatchObject({
      id: "wamid.sent2",
      kind: "waiting",
      from: "201222222222",
      status: "delivered",
    });
  });

  it("caps the list at 50 conversations", async () => {
    const docs = Array.from({ length: 60 }, (_, i) =>
      replyDoc(
        `wamid.${String(i).padStart(2, "0")}`,
        `2026-12-08T${String(i % 24).padStart(2, "0")}:00:00.000Z`,
        { contextId: { stringValue: `wamid.sent-${i}` } },
      ),
    );
    mocks.firestoreAdminList.mockImplementation((collection) =>
      collection === "whatsappReplies"
        ? Promise.resolve(docs)
        : Promise.resolve([]),
    );
    const body = await (await get()).json();
    expect(body.conversations).toHaveLength(50);
  });

  it("still returns replies when the statuses list fails", async () => {
    mocks.firestoreAdminList.mockImplementation((collection) => {
      if (collection === "whatsappReplies")
        return Promise.resolve([
          replyDoc("wamid.new", "2026-12-08T12:00:00.000Z"),
        ]);
      return Promise.reject(new Error("boom"));
    });
    const body = await (await get()).json();
    expect(body.ok).toBe(true);
    expect(body.conversations).toHaveLength(1);
    expect(body.conversations[0].status).toBe(null);
  });

  it("still returns replies when the orders lookup fails", async () => {
    mocks.firestoreAdminList.mockImplementation((collection) =>
      collection === "whatsappReplies"
        ? Promise.resolve([replyDoc("wamid.new", "2026-12-08T12:00:00.000Z")])
        : Promise.resolve([]),
    );
    mocks.serverOrderStoreQuery.mockRejectedValueOnce(new Error("boom"));
    const body = await (await get()).json();
    expect(body.ok).toBe(true);
    expect(body.conversations).toHaveLength(1);
    expect(body.conversations[0].customerName).toBe(null);
    expect(body.conversations[0].order).toBe(null);
  });

  it("answers 503 when the replies list fails", async () => {
    mocks.firestoreAdminList.mockRejectedValueOnce(new Error("boom"));
    const res = await get();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      ok: false,
      error: "replies_unavailable",
    });
  });

  it("reports canDelete from the role so the page can hide the delete UI", async () => {
    const cases = [
      ["owner", true],
      ["admin", true],
      ["orders", true],
      ["viewer", false],
      ["products", false],
    ];
    for (const [role, expected] of cases) {
      mocks.verifyAdminPermission.mockResolvedValueOnce({
        ok: true,
        uid: "staff-1",
        role,
        status: 200,
      });
      const body = await (await get()).json();
      expect(body.canDelete).toBe(expected);
    }
  });

  it("reports canReply from the role so the page can hide the reply box", async () => {
    const cases = [
      ["owner", true],
      ["admin", true],
      ["orders", true],
      ["viewer", false],
      ["products", false],
    ];
    for (const [role, expected] of cases) {
      mocks.verifyAdminPermission.mockResolvedValueOnce({
        ok: true,
        uid: "staff-1",
        role,
        status: 200,
      });
      const body = await (await get()).json();
      expect(body.canReply).toBe(expected);
    }
  });

  it("attaches sent replies with their delivery status", async () => {
    mocks.firestoreAdminList.mockImplementation((collection) => {
      if (collection === "whatsappReplies")
        return Promise.resolve([
          replyDoc("wamid.new", "2026-12-08T12:00:00.000Z"),
        ]);
      if (collection === "whatsappStatuses")
        return Promise.resolve([
          statusDoc("wamid.sent1", "2026-12-08T11:00:00.000Z"),
          statusDoc("wamid.sent-reply-1", "2026-12-08T12:30:00.000Z", {
            status: { stringValue: "delivered" },
          }),
        ]);
      return Promise.resolve([]);
    });
    mocks.firestoreAdminListAll.mockResolvedValue({
      documents: [
        sentDoc("wamid.sent-reply-1", "wamid.new", "تمام، هنشحن طلبك."),
      ],
      truncated: false,
    });
    const body = await (await get()).json();
    expect(body.ok).toBe(true);
    expect(body.canReply).toBe(true);
    expect(mocks.firestoreAdminListAll).toHaveBeenCalledWith("whatsappSent");
    expect(body.conversations).toHaveLength(1);
    expect(body.conversations[0].sentReplies).toHaveLength(1);
    expect(body.conversations[0].sentReplies[0]).toMatchObject({
      id: "wamid.sent-reply-1",
      text: "تمام، هنشحن طلبك.",
      status: "delivered",
      statusReceivedAt: "2026-12-08T12:30:00.000Z",
    });
  });
});

describe("DELETE /api/admin/whatsapp/replies", () => {
  it("requires the orders.edit permission", async () => {
    mocks.verifyAdminPermission.mockResolvedValueOnce({
      ok: false,
      reason: "unauthorized",
      status: 401,
    });
    const res = await del({ ids: ["wamid.r1"] });
    expect(res.status).toBe(401);
    expect(mocks.verifyAdminPermission).toHaveBeenCalledWith(
      expect.anything(),
      "orders.edit",
    );
    expect(mocks.firestoreAdminDelete).not.toHaveBeenCalled();
  });

  it("deletes the reply, its own status doc and the answered-message status", async () => {
    const res = await del({
      ids: ["wamid.r1"],
      contextIds: ["wamid.sent1"],
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, deleted: ["wamid.r1"] });
    expect(mocks.firestoreAdminDelete).toHaveBeenCalledWith(
      "whatsappReplies",
      "wamid.r1",
    );
    expect(mocks.firestoreAdminDelete).toHaveBeenCalledWith(
      "whatsappStatuses",
      "wamid.r1",
    );
    expect(mocks.firestoreAdminDelete).toHaveBeenCalledWith(
      "whatsappStatuses",
      "wamid.sent1",
    );
    expect(mocks.firestoreAdminDelete).toHaveBeenCalledTimes(3);
  });

  it("accepts the single-id form and bulk ids", async () => {
    const single = await del({ id: "wamid.r1" });
    expect(single.status).toBe(200);
    expect(await single.json()).toEqual({
      ok: true,
      deleted: ["wamid.r1"],
    });

    mocks.firestoreAdminDelete.mockClear();
    const bulk = await del({
      ids: ["wamid.r1", "wamid.r2"],
      contextIds: ["wamid.sent1", "wamid.sent1"],
    });
    expect(bulk.status).toBe(200);
    expect(await bulk.json()).toEqual({
      ok: true,
      deleted: ["wamid.r1", "wamid.r2"],
    });
    // The shared contextId is deleted once, not twice.
    expect(
      mocks.firestoreAdminDelete.mock.calls.filter(
        ([c, id]) => c === "whatsappStatuses" && id === "wamid.sent1",
      ),
    ).toHaveLength(1);
  });

  it("rejects empty, oversized and unsafe ids", async () => {
    for (const bad of [
      {},
      { ids: [] },
      { ids: ["ok", "bad/id"] },
      { ids: Array.from({ length: 51 }, (_, i) => `wamid.${i}`) },
      { ids: ["wamid.r1"], contextIds: ["bad/id"] },
      {
        ids: ["wamid.r1"],
        contextIds: Array.from({ length: 51 }, (_, i) => `wamid.c${i}`),
      },
      { ids: ["wamid.r1"], statusIds: ["bad/id"] },
      {
        ids: ["wamid.r1"],
        statusIds: Array.from({ length: 51 }, (_, i) => `wamid.s${i}`),
      },
    ]) {
      const res = await del(bad);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        ok: false,
        error: "invalid_ids",
      });
    }
    expect(mocks.firestoreAdminDelete).not.toHaveBeenCalled();
  });

  it("logs each successful delete with the acting uid", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await del({ ids: ["wamid.r1"], contextIds: ["wamid.sent1"] });
    expect(res.status).toBe(200);
    const deleted = spy.mock.calls
      .map(([line]) => String(line))
      .filter((line) => line.includes("REPLIES_DELETED"));
    // reply doc + its own status doc + the answered-message status doc
    expect(deleted).toHaveLength(3);
    expect(deleted.every((line) => line.includes("staff-1"))).toBe(true);
    expect(deleted.some((line) => line.includes("wamid.sent1"))).toBe(true);
    spy.mockRestore();
  });

  it("deletes the linked status of a free-text reply once", async () => {
    // رد نصي حر: بلا contextId، فالصفحة بتبعت statusId بدلًا منه.
    const res = await del({
      ids: ["wamid.freeText"],
      statusIds: ["wamid.sentFree"],
    });
    expect(res.status).toBe(200);
    expect(mocks.firestoreAdminDelete).toHaveBeenCalledWith(
      "whatsappStatuses",
      "wamid.sentFree",
    );

    // نفس المعرّف في statusIds و contextIds: يُحذف مرة واحدة فقط.
    mocks.firestoreAdminDelete.mockClear();
    const overlap = await del({
      ids: ["wamid.freeText"],
      contextIds: ["wamid.sentFree"],
      statusIds: ["wamid.sentFree"],
    });
    expect(overlap.status).toBe(200);
    const statusDeletes = mocks.firestoreAdminDelete.mock.calls.filter(
      ([collection, id]) =>
        collection === "whatsappStatuses" && id === "wamid.sentFree",
    );
    expect(statusDeletes).toHaveLength(1);
  });

  it("answers 503 when a delete fails", async () => {
    mocks.firestoreAdminDelete.mockRejectedValueOnce(new Error("boom"));
    const res = await del({ ids: ["wamid.r1"] });
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.error).toBe("delete_failed");
  });

  it("deletes the sent replies linked to a deleted conversation", async () => {
    mocks.firestoreAdminListAll.mockResolvedValue({
      documents: [
        sentDoc("wamid.sent-reply-1", "wamid.r1", "تمام."),
        sentDoc("wamid.sent-reply-2", "wamid.other", "أهلًا."),
        // رد اتبعت من بطاقة انتظار: متخزن بمعرّف سجل التسليم.
        sentDoc("wamid.sent-reply-3", "wamid.status-1", "من بطاقة انتظار."),
      ],
      truncated: false,
    });
    const res = await del({ ids: ["wamid.r1"], statusIds: ["wamid.status-1"] });
    expect(res.status).toBe(200);
    expect(mocks.firestoreAdminDelete).toHaveBeenCalledWith(
      "whatsappSent",
      "wamid.sent-reply-1",
    );
    expect(mocks.firestoreAdminDelete).toHaveBeenCalledWith(
      "whatsappSent",
      "wamid.sent-reply-3",
    );
    expect(mocks.firestoreAdminDelete).not.toHaveBeenCalledWith(
      "whatsappSent",
      "wamid.sent-reply-2",
    );
  });
});
