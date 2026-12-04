// Tests for /api/admin/test-mode — the admin-only switch for the test-order
// window. Only orders.edit staff may read or write it, and the written state
// must never contain a plain phone number or email.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyAdminPermission: vi.fn(),
  firestoreAdminGet: vi.fn(),
  firestoreAdminSet: vi.fn(),
}));

vi.mock("@/lib/verifyAdminIdToken", () => ({ verifyAdminPermission: mocks.verifyAdminPermission }));
vi.mock("@/lib/firestoreAdmin", () => ({
  firestoreAdminGet: mocks.firestoreAdminGet,
  firestoreAdminSet: mocks.firestoreAdminSet,
  parseFirestoreDoc: (doc) => {
    if (!doc || typeof doc !== "object") return null;
    const out = {};
    for (const [key, value] of Object.entries(doc.fields || {})) {
      if (typeof value?.stringValue === "string") out[key] = value.stringValue;
      else if (typeof value?.integerValue === "string") out[key] = Number(value.integerValue);
      else if (typeof value?.doubleValue === "number") out[key] = value.doubleValue;
    }
    return out;
  },
}));

import { GET, POST } from "@/app/api/admin/test-mode/route";
import { TEST_MODE_WINDOW_MS } from "@/lib/testMode";

const STAFF = { ok: true, uid: "staff-1", role: "owner", status: 200 };
const NOW = Date.parse("2026-12-04T12:00:00Z");

function restDoc(data) {
  const fields = {};
  for (const [key, value] of Object.entries(data)) {
    if (typeof value === "string") fields[key] = { stringValue: value };
    else if (typeof value === "number") fields[key] = { integerValue: String(value) };
  }
  return { name: "projects/p/databases/(default)/documents/WindTestMode/current", fields };
}

const get = () => GET(new Request("https://windeg.com/api/admin/test-mode"));
const post = (body) =>
  POST(
    new Request("https://windeg.com/api/admin/test-mode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

describe("/api/admin/test-mode", () => {
  let stored;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    stored = null;
    mocks.verifyAdminPermission.mockReset();
    mocks.firestoreAdminGet.mockReset();
    mocks.firestoreAdminSet.mockReset();
    mocks.verifyAdminPermission.mockResolvedValue(STAFF);
    mocks.firestoreAdminGet.mockImplementation(async () => (stored ? restDoc(stored) : null));
    mocks.firestoreAdminSet.mockImplementation(async (_collection, _docId, data) => {
      stored = data;
      return { ok: true };
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("rejects a request without a staff token (401)", async () => {
    mocks.verifyAdminPermission.mockResolvedValue({ ok: false, reason: "missing_bearer_token", status: 401 });
    expect((await get()).status).toBe(401);
    expect((await post({ action: "arm", phone: "01055351494" })).status).toBe(401);
    expect(mocks.firestoreAdminSet).not.toHaveBeenCalled();
  });

  it("rejects a staff role without orders.edit (403)", async () => {
    mocks.verifyAdminPermission.mockResolvedValue({ ok: false, reason: "not_staff", status: 403 });
    expect((await post({ action: "arm", phone: "01055351494" })).status).toBe(403);
    expect(mocks.firestoreAdminSet).not.toHaveBeenCalled();
  });

  it("reports a closed window before anything is armed", async () => {
    const body = await (await get()).json();
    expect(body.active).toBe(false);
    expect(body.remainingMs).toBe(0);
    expect(body.hasPhoneIdentity).toBe(false);
  });

  it("arms a 30-minute window with hashed identities only", async () => {
    const res = await post({ action: "arm", phone: "01055351494", email: "windegp@gmail.com" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.active).toBe(true);
    expect(body.remainingMs).toBe(TEST_MODE_WINDOW_MS);
    expect(body.hasPhoneIdentity).toBe(true);
    expect(body.hasEmailIdentity).toBe(true);
    expect(body.armedBy).toBe("staff-1");

    expect(mocks.firestoreAdminSet).toHaveBeenCalledTimes(1);
    const [collection, docId, data] = mocks.firestoreAdminSet.mock.calls[0];
    expect(collection).toBe("WindTestMode");
    expect(docId).toBe("current");
    expect(data.enabledUntil).toBe(NOW + TEST_MODE_WINDOW_MS);
    expect(data.phoneHash).toMatch(/^[0-9a-f]{64}$/);
    expect(data.emailHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(data)).not.toContain("01055351494");
    expect(JSON.stringify(data)).not.toContain("windegp@gmail.com");
    expect(JSON.stringify(body)).not.toContain(data.phoneHash);
  });

  it("refuses to arm without any identity", async () => {
    const res = await post({ action: "arm", phone: "  ", email: "" });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("missing_identity");
    expect(mocks.firestoreAdminSet).not.toHaveBeenCalled();
  });

  it("refuses an unknown action", async () => {
    const res = await post({ action: "extend" });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("invalid_action");
  });

  it("closes the window and drops the stored identities", async () => {
    await post({ action: "arm", phone: "01055351494", email: "windegp@gmail.com" });
    vi.setSystemTime(NOW + 60 * 1000);
    const res = await post({ action: "close" });
    const body = await res.json();
    expect(body.active).toBe(false);
    expect(body.remainingMs).toBe(0);
    expect(stored.enabledUntil).toBe(0);
    expect(stored.phoneHash).toBe("");
    expect(stored.emailHash).toBe("");
  });

  it("reports a closed window after the 30 minutes pass on their own", async () => {
    await post({ action: "arm", phone: "01055351494" });
    vi.setSystemTime(NOW + TEST_MODE_WINDOW_MS + 1000);
    const body = await (await get()).json();
    expect(body.active).toBe(false);
    expect(body.remainingMs).toBe(0);
  });

  it("answers 503 when the state cannot be written", async () => {
    mocks.firestoreAdminSet.mockRejectedValue(new Error("firestore down"));
    const res = await post({ action: "arm", phone: "01055351494" });
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("test_mode_write_failed");
  });
});
