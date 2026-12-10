// Tests for POST /api/admin/whatsapp/read — the per-conversation read
// marker behind the unread counter. Auth and the Firestore write are
// mocked; the permission gate, phone normalisation and validation run
// for real.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyAdminPermission: vi.fn(),
  firestoreAdminSet: vi.fn(),
}));

vi.mock("@/lib/verifyAdminIdToken", () => ({
  verifyAdminPermission: mocks.verifyAdminPermission,
}));

vi.mock("@/lib/firestoreAdmin", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    firestoreAdminSet: mocks.firestoreAdminSet,
  };
});

import { POST } from "@/app/api/admin/whatsapp/read/route";

const AUTH = { ok: true, uid: "staff-1", role: "admin", status: 200 };
const URL = "https://www.windeg.com/api/admin/whatsapp/read";

function post(body) {
  return POST(
    new Request(URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  mocks.verifyAdminPermission.mockReset();
  mocks.verifyAdminPermission.mockResolvedValue(AUTH);
  mocks.firestoreAdminSet.mockReset();
  mocks.firestoreAdminSet.mockResolvedValue(undefined);
});

describe("POST /api/admin/whatsapp/read", () => {
  it("requires the orders.view permission", async () => {
    mocks.verifyAdminPermission.mockResolvedValueOnce({
      ok: false,
      reason: "unauthorized",
      status: 401,
    });
    const res = await post({ phone: "01055351494" });
    expect(res.status).toBe(401);
    expect(mocks.verifyAdminPermission).toHaveBeenCalledWith(
      expect.anything(),
      "orders.view",
    );
    expect(mocks.firestoreAdminSet).not.toHaveBeenCalled();
  });

  it("answers 403 when the caller lacks the permission", async () => {
    mocks.verifyAdminPermission.mockResolvedValueOnce({
      ok: false,
      reason: "forbidden_missing_permission",
      status: 403,
    });
    expect((await post({ phone: "01055351494" })).status).toBe(403);
  });

  it("writes one marker per conversation, keyed by the normalised phone", async () => {
    const res = await post({ phone: "01055351494" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    // المفتاح المحلي: نفس مفتاح بناء المحادثات في القائمة.
    expect(body.phone).toBe("01055351494");
    expect(typeof body.lastReadAt).toBe("string");
    expect(mocks.firestoreAdminSet).toHaveBeenCalledWith(
      "whatsappReads",
      "01055351494",
      {
        phone: "01055351494",
        lastReadAt: body.lastReadAt,
        readBy: "staff-1",
      },
    );
  });

  it("accepts the 20-prefixed form and stores the same document", async () => {
    const res = await post({ phone: "+20 105 535 1494" });
    expect(res.status).toBe(200);
    expect((await res.json()).phone).toBe("01055351494");
    expect(mocks.firestoreAdminSet.mock.calls[0][1]).toBe("01055351494");
  });

  it("accepts a number stored in an unusual shape and keys it the same way", async () => {
    for (const shape of ["2001055351494", "00201055351494", "1055351494"]) {
      mocks.firestoreAdminSet.mockClear();
      const res = await post({ phone: shape });
      expect(res.status).toBe(200);
      expect(mocks.firestoreAdminSet.mock.calls[0][1]).toBe("01055351494");
      expect(mocks.firestoreAdminSet.mock.calls[0][2].phone).toBe(
        "01055351494",
      );
    }
  });

  it("rejects a missing or invalid phone without writing", async () => {
    for (const body of [{}, { phone: "" }, { phone: "abc" }, { phone: "12" }]) {
      const res = await post(body);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        ok: false,
        error: "invalid_phone",
      });
    }
    expect(mocks.firestoreAdminSet).not.toHaveBeenCalled();
  });

  it("strips path characters instead of letting them reach the document id", async () => {
    const res = await post({ phone: "201055351494/../x" });
    expect(res.status).toBe(200);
    expect(mocks.firestoreAdminSet.mock.calls[0][1]).toBe("01055351494");
  });

  it("answers 503 when the marker cannot be written", async () => {
    mocks.firestoreAdminSet.mockRejectedValueOnce(new Error("boom"));
    const res = await post({ phone: "01055351494" });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      ok: false,
      error: "read_marker_failed",
    });
  });
});
