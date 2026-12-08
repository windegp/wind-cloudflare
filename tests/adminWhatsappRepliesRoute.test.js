// Tests for GET /api/admin/whatsapp/replies. Auth and the Firestore
// admin list are mocked; the permission gate, sorting and cap run
// for real.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyAdminPermission: vi.fn(),
  firestoreAdminList: vi.fn(),
}));

vi.mock("@/lib/verifyAdminIdToken", () => ({
  verifyAdminPermission: mocks.verifyAdminPermission,
}));

vi.mock("@/lib/firestoreAdmin", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, firestoreAdminList: mocks.firestoreAdminList };
});

import { GET } from "@/app/api/admin/whatsapp/replies/route";

const AUTH = { ok: true, uid: "staff-1", role: "admin", status: 200 };

function restDoc(id, receivedAt, extra = {}) {
  return {
    name: `projects/wind-reviews/databases/(default)/documents/whatsappReplies/${id}`,
    fields: {
      id: { stringValue: id },
      from: { stringValue: "201055351494" },
      receivedAt: { stringValue: receivedAt },
      type: { stringValue: "button" },
      buttonText: { stringValue: "Confirm" },
      ...extra,
    },
  };
}

function get() {
  return GET(new Request("https://www.windeg.com/api/admin/whatsapp/replies"));
}

beforeEach(() => {
  mocks.verifyAdminPermission.mockResolvedValue(AUTH);
  mocks.firestoreAdminList.mockResolvedValue([]);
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
    expect(mocks.verifyAdminPermission).toHaveBeenCalledWith(expect.anything(), "orders.view");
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

  it("lists replies newest first", async () => {
    mocks.firestoreAdminList.mockResolvedValueOnce([
      restDoc("wamid.old", "2026-12-08T10:00:00.000Z"),
      restDoc("wamid.new", "2026-12-08T12:00:00.000Z"),
      restDoc("wamid.mid", "2026-12-08T11:00:00.000Z"),
    ]);
    const res = await get();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.replies.map((r) => r.id)).toEqual(["wamid.new", "wamid.mid", "wamid.old"]);
    expect(body.replies[0]).toMatchObject({ _id: "wamid.new", buttonText: "Confirm" });
    expect(mocks.firestoreAdminList).toHaveBeenCalledWith("whatsappReplies");
  });

  it("caps the list at 50 replies", async () => {
    const docs = Array.from({ length: 60 }, (_, i) =>
      restDoc(`wamid.${String(i).padStart(2, "0")}`, `2026-12-08T${String(i % 24).padStart(2, "0")}:00:00.000Z`),
    );
    mocks.firestoreAdminList.mockResolvedValueOnce(docs);
    const body = await (await get()).json();
    expect(body.replies).toHaveLength(50);
  });

  it("answers 503 when the Firestore list fails", async () => {
    mocks.firestoreAdminList.mockRejectedValueOnce(new Error("boom"));
    const res = await get();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, error: "replies_unavailable" });
  });
});
