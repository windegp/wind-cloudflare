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
  firestoreAdminGet: vi.fn(),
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
    firestoreAdminGet: mocks.firestoreAdminGet,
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

function isoAgo(hours) {
  return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
}

function sentDocAt(id, conversationId, text, sentAt) {
  const doc = sentDoc(id, conversationId, text);
  doc.fields.sentAt = { stringValue: sentAt };
  return doc;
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

  it("groups every reply from one phone into a single thread, newest first", async () => {
    const recent = isoAgo(3);
    const older = isoAgo(5);
    const status = isoAgo(4);
    mocks.firestoreAdminList.mockImplementation((collection) => {
      if (collection === "whatsappReplies")
        return Promise.resolve([
          replyDoc("wamid.old", older, {
            contextId: { stringValue: "wamid.sent-old" },
          }),
          replyDoc("wamid.new", recent),
        ]);
      if (collection === "whatsappStatuses")
        return Promise.resolve([statusDoc("wamid.sent1", status)]);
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
          "Fulfillment Status": "shipped",
          "Created at": "2026-12-08 21:39:00 +0200",
          lineItems: [],
        },
      },
    ]);
    const res = await get();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.threads).toHaveLength(1);
    const thread = body.threads[0];
    expect(thread).toMatchObject({
      phone: "201055351494",
      customerName: "شيريهان محمد",
      state: "confirm",
      unread: 2,
      archived: false,
    });
    expect(thread.order).toMatchObject({ label: "#1003", total: 742 });
    // كل رد ورسالة التأكيد المقابلة له في نفس المحادثة، مرتبة بالوقت.
    expect(thread.messages.map((m) => m.kind)).toEqual([
      "out",
      "in",
      "out",
      "in",
    ]);
    expect(thread.messages[3]).toMatchObject({
      id: "wamid.new",
      intent: "confirm",
      at: recent,
    });
    expect(thread.lastMessage).toMatchObject({ kind: "in" });
    // معرّف مستند حقيقي يصلح لمسار الرد (المحادثة مفتاحية بالرقم).
    expect(thread.replyTargetId).toBe("wamid.new");
    expect(mocks.firestoreAdminList).toHaveBeenCalledWith("whatsappReplies");
    expect(mocks.firestoreAdminList).toHaveBeenCalledWith("whatsappStatuses");
    expect(mocks.serverOrderStoreQuery).toHaveBeenCalledWith("Orders", {
      orderBy: { field: "Created at", direction: "DESCENDING" },
      limit: 100,
    });
  });

  it("keeps the latest intent as the state and the earlier one in history", async () => {
    mocks.firestoreAdminList.mockImplementation((collection) =>
      collection === "whatsappReplies"
        ? Promise.resolve([
            replyDoc("wamid.confirm", isoAgo(6)),
            replyDoc("wamid.cancel", isoAgo(2), {
              intent: { stringValue: "cancel" },
              buttonText: { stringValue: "Cancel" },
              buttonId: { stringValue: "Cancel" },
            }),
          ])
        : Promise.resolve([]),
    );
    const body = await (await get()).json();
    expect(body.threads).toHaveLength(1);
    expect(body.threads[0].state).toBe("cancel");
    const intents = body.threads[0].messages
      .filter((m) => m.kind === "in")
      .map((m) => m.intent);
    expect(intents).toEqual(["confirm", "cancel"]);
  });

  it("counts only customer messages newer than the last read", async () => {
    const readAt = isoAgo(5);
    mocks.firestoreAdminList.mockImplementation((collection) =>
      collection === "whatsappReplies"
        ? Promise.resolve([
            replyDoc("wamid.first", isoAgo(9)),
            replyDoc("wamid.second", isoAgo(1), {
              intent: { stringValue: "cancel" },
            }),
          ])
        : Promise.resolve([]),
    );
    mocks.firestoreAdminListAll.mockImplementation((collection) =>
      Promise.resolve(
        collection === "whatsappReads"
          ? {
              documents: [
                {
                  name: "projects/wind-reviews/databases/(default)/documents/whatsappReads/201055351494",
                  fields: {
                    phone: { stringValue: "201055351494" },
                    lastReadAt: { stringValue: readAt },
                  },
                },
              ],
              truncated: false,
            }
          : { documents: [], truncated: false },
      ),
    );
    const body = await (await get()).json();
    expect(body.threads).toHaveLength(1);
    expect(body.threads[0].unread).toBe(1);
    expect(body.threads[0].lastReadAt).toBe(readAt);
  });

  it("archives an idle thread and a finished one, keeping both out of the open list", async () => {
    mocks.firestoreAdminList.mockImplementation((collection) =>
      collection === "whatsappReplies"
        ? Promise.resolve([
            // نشاط جديد: تفضل مفتوحة.
            replyDoc("wamid.fresh", isoAgo(2)),
            // بلا نشاط 15 يومًا: مؤرشفة.
            replyDoc("wamid.idle", isoAgo(24 * 15), {
              from: { stringValue: "201222222222" },
            }),
            // طلب مُسلَّم وآخر نشاط 4 أيام: مؤرشفة.
            replyDoc("wamid.done", isoAgo(24 * 4), {
              // 201033333333 يُطبَّع إلى 01033333333 فيطابق هاتف الطلب.
              from: { stringValue: "201033333333" },
            }),
          ])
        : Promise.resolve([]),
    );
    mocks.serverOrderStoreQuery.mockResolvedValueOnce([
      {
        id: "order-3",
        data: {
          "Billing Name": "عميل مُسلَّم",
          Phone: "01033333333",
          "Order Number": 1009,
          Total: 500,
          "Fulfillment Status": "delivered",
          "Created at": "2026-11-01 10:00:00 +0200",
          lineItems: [],
        },
      },
    ]);
    const body = await (await get()).json();
    expect(body.threads.map((t) => t.phone)).toEqual(["201055351494"]);
    const archived = Object.fromEntries(
      body.archived.map((t) => [t.phone, t.archivedReason]),
    );
    expect(archived).toEqual({
      "201222222222": "idle",
      "201033333333": "terminal",
    });
    // لا حذف: كل الرسائل موجودة في المحادثة المؤرشفة.
    const done = body.archived.find((t) => t.phone === "201033333333");
    expect(done.messages).toHaveLength(2);
    expect(done.deleteIds.ids).toEqual(["wamid.done"]);
  });

  it("adds a waiting thread for an unanswered sent message", async () => {
    mocks.firestoreAdminList.mockImplementation((collection) => {
      if (collection === "whatsappStatuses")
        return Promise.resolve([
          statusDoc("wamid.sent2", isoAgo(4), {
            to: { stringValue: "201222222222" },
            status: { stringValue: "delivered" },
          }),
        ]);
      return Promise.resolve([]);
    });
    const body = await (await get()).json();
    expect(body.threads).toHaveLength(1);
    expect(body.threads[0]).toMatchObject({
      phone: "201222222222",
      state: null,
      unread: 0,
    });
    expect(body.threads[0].messages).toHaveLength(1);
    expect(body.threads[0].messages[0]).toMatchObject({
      kind: "out",
      id: "wamid.sent2",
      status: "delivered",
    });
    expect(body.threads[0].lastMessage).toMatchObject({ kind: "out" });
    expect(body.threads[0].replyTargetId).toBe("wamid.sent2");
  });

  it("caps the list at 50 threads", async () => {
    const docs = Array.from({ length: 60 }, (_, i) =>
      replyDoc(`wamid.${String(i).padStart(2, "0")}`, isoAgo(60 - i), {
        from: { stringValue: `2012${String(i).padStart(8, "0")}` },
        contextId: { stringValue: `wamid.sent-${i}` },
      }),
    );
    mocks.firestoreAdminList.mockImplementation((collection) =>
      collection === "whatsappReplies"
        ? Promise.resolve(docs)
        : Promise.resolve([]),
    );
    const body = await (await get()).json();
    expect(body.threads).toHaveLength(50);
    expect(body.archived).toHaveLength(0);
  });

  it("still returns threads when the statuses list fails", async () => {
    mocks.firestoreAdminList.mockImplementation((collection) => {
      if (collection === "whatsappReplies")
        return Promise.resolve([replyDoc("wamid.new", isoAgo(2))]);
      return Promise.reject(new Error("boom"));
    });
    const body = await (await get()).json();
    expect(body.ok).toBe(true);
    expect(body.threads).toHaveLength(1);
    // لا سجل تسليم ولا طلب مرتبط، فالمحادثة فيها الرد الوارد فقط.
    expect(body.threads[0].messages.map((m) => m.kind)).toEqual(["in"]);
  });

  it("still returns threads when the orders lookup fails", async () => {
    mocks.firestoreAdminList.mockImplementation((collection) =>
      collection === "whatsappReplies"
        ? Promise.resolve([replyDoc("wamid.new", isoAgo(2))])
        : Promise.resolve([]),
    );
    mocks.serverOrderStoreQuery.mockRejectedValueOnce(new Error("boom"));
    const body = await (await get()).json();
    expect(body.ok).toBe(true);
    expect(body.threads).toHaveLength(1);
    expect(body.threads[0].customerName).toBe(null);
    expect(body.threads[0].order).toBe(null);
    expect(body.threads[0].fulfillment).toBe(null);
  });

  it("still returns threads when the read markers fail", async () => {
    mocks.firestoreAdminList.mockImplementation((collection) =>
      collection === "whatsappReplies"
        ? Promise.resolve([replyDoc("wamid.new", isoAgo(2))])
        : Promise.resolve([]),
    );
    mocks.firestoreAdminListAll.mockImplementation((collection) =>
      collection === "whatsappReads"
        ? Promise.reject(new Error("boom"))
        : Promise.resolve({ documents: [], truncated: false }),
    );
    const body = await (await get()).json();
    expect(body.ok).toBe(true);
    expect(body.threads).toHaveLength(1);
    expect(body.threads[0].unread).toBe(1);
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

  it("keeps a reply sent from the page in the thread with its delivery status", async () => {
    const replyAt = isoAgo(6);
    const sentAt = isoAgo(2);
    const readAt = isoAgo(1);
    mocks.firestoreAdminList.mockImplementation((collection) => {
      if (collection === "whatsappReplies")
        return Promise.resolve([replyDoc("wamid.new", replyAt)]);
      if (collection === "whatsappStatuses")
        return Promise.resolve([
          statusDoc("wamid.sent1", isoAgo(7)),
          statusDoc("wamid.sent-reply-1", readAt, {
            status: { stringValue: "read" },
          }),
        ]);
      return Promise.resolve([]);
    });
    mocks.firestoreAdminListAll.mockImplementation((collection) =>
      Promise.resolve(
        collection === "whatsappSent"
          ? {
              documents: [
                sentDocAt(
                  "wamid.sent-reply-1",
                  "wamid.new",
                  "تمام، هنشحن طلبك.",
                  sentAt,
                ),
              ],
              truncated: false,
            }
          : { documents: [], truncated: false },
      ),
    );
    const body = await (await get()).json();
    expect(body.ok).toBe(true);
    expect(body.canReply).toBe(true);
    expect(mocks.firestoreAdminListAll).toHaveBeenCalledWith("whatsappSent");
    expect(body.threads).toHaveLength(1);
    const sent = body.threads[0].messages.find(
      (m) => m.id === "wamid.sent-reply-1",
    );
    expect(sent).toMatchObject({
      kind: "out",
      text: "تمام، هنشحن طلبك.",
      status: "read",
      statusReceivedAt: readAt,
    });
    // الرسالة المرسلة هي آخر نشاط، فتظهر في معاينة القائمة.
    expect(body.threads[0].lastMessage).toMatchObject({
      kind: "out",
      preview: "تمام، هنشحن طلبك.",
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
    expect(await res.json()).toMatchObject({ ok: true, deleted: ["wamid.r1"] });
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
    expect(await single.json()).toMatchObject({
      ok: true,
      deleted: ["wamid.r1"],
    });

    mocks.firestoreAdminDelete.mockClear();
    const bulk = await del({
      ids: ["wamid.r1", "wamid.r2"],
      contextIds: ["wamid.sent1", "wamid.sent1"],
    });
    expect(bulk.status).toBe(200);
    expect(await bulk.json()).toMatchObject({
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

  it("deletes a waiting conversation that has no reply doc", async () => {
    // محادثة "في انتظار الرد": مفيش رد، فالسجلات في statusIds بس.
    mocks.firestoreAdminGet.mockResolvedValue(
      statusDoc("wamid.sent2", "2026-12-10T10:00:00Z"),
    );
    const res = await del({
      ids: [],
      contextIds: ["wamid.sent2"],
      statusIds: ["wamid.sent2"],
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    // سجل التسليم اتحذف مرة واحدة (contextId و statusId نفس المستند).
    expect(
      mocks.firestoreAdminDelete.mock.calls.filter(
        ([collection, id]) =>
          collection === "whatsappStatuses" && id === "wamid.sent2",
      ),
    ).toHaveLength(1);
    // الصفحة مفهرسة بالرقم، فالسيرفر بيرجّع معرّف المحادثة.
    expect(body.threads).toEqual(["01055351494"]);
    expect(body.deletedDocs).toEqual(["wamid.sent2"]);
  });

  it("returns the thread ids and every deleted doc id", async () => {
    mocks.firestoreAdminGet.mockImplementation((collection, id) =>
      Promise.resolve(
        collection === "whatsappReplies"
          ? replyDoc(id, "2026-12-10T10:00:00Z")
          : statusDoc(id, "2026-12-10T10:00:00Z"),
      ),
    );
    const res = await del({ ids: ["wamid.r1"], contextIds: ["wamid.sent1"] });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.threads).toEqual(["01055351494"]);
    expect([...body.deletedDocs].sort()).toEqual(["wamid.r1", "wamid.sent1"]);
  });

  it("still deletes when the thread lookup fails, just without the thread id", async () => {
    mocks.firestoreAdminGet.mockRejectedValue(new Error("firestore down"));
    const res = await del({ ids: ["wamid.r1"] });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.threads).toEqual([]);
    expect(body.deletedDocs).toEqual(["wamid.r1"]);
  });

  it("rejects a request with no ids at all", async () => {
    for (const bad of [{}, { ids: [], contextIds: [], statusIds: [] }]) {
      const res = await del(bad);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ ok: false, error: "invalid_ids" });
    }
    expect(mocks.firestoreAdminDelete).not.toHaveBeenCalled();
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
