// Tests for POST /api/test-mode/check — the checkout page asks this before it
// writes an order. It answers true/false only, and every failure path answers
// false so a normal order keeps its normal tracking.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(),
  firestoreAdminGet: vi.fn(),
}));

vi.mock("@/lib/apiGuards", () => ({ enforceRateLimit: mocks.enforceRateLimit }));
vi.mock("@/lib/firestoreAdmin", () => ({
  firestoreAdminGet: mocks.firestoreAdminGet,
  parseFirestoreDoc: (doc) => {
    if (!doc || typeof doc !== "object") return null;
    const out = {};
    for (const [key, value] of Object.entries(doc.fields || {})) {
      if (typeof value?.stringValue === "string") out[key] = value.stringValue;
      else if (typeof value?.integerValue === "string") out[key] = Number(value.integerValue);
    }
    return out;
  },
}));

import { POST } from "@/app/api/test-mode/check/route";
import { buildTestModeState } from "@/lib/testMode";

const OWNER = { phone: "01055351494", email: "windegp@gmail.com" };

function restDoc(data) {
  const fields = {};
  for (const [key, value] of Object.entries(data)) {
    if (typeof value === "string") fields[key] = { stringValue: value };
    else if (typeof value === "number") fields[key] = { integerValue: String(value) };
  }
  return { name: "projects/p/databases/(default)/documents/WindTestMode/current", fields };
}

const call = (body) =>
  POST(
    new Request("https://windeg.com/api/test-mode/check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

describe("POST /api/test-mode/check", () => {
  beforeEach(() => {
    mocks.enforceRateLimit.mockReset();
    mocks.firestoreAdminGet.mockReset();
    mocks.enforceRateLimit.mockResolvedValue(null);
  });

  it("answers true for the armed identity while the window is open", async () => {
    mocks.firestoreAdminGet.mockResolvedValue(restDoc(await buildTestModeState(OWNER)));
    const res = await call({ phone: OWNER.phone });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ test: true });
    expect(res.headers.get("Cache-Control")).toBe("no-store, private");
  });

  it("matches on the email too", async () => {
    mocks.firestoreAdminGet.mockResolvedValue(restDoc(await buildTestModeState(OWNER)));
    expect(await (await call({ email: "WindEGP@gmail.com" })).json()).toEqual({ test: true });
  });

  it("answers false once the window has expired", async () => {
    const expired = await buildTestModeState({ ...OWNER, now: Date.now() - 31 * 60 * 1000 });
    mocks.firestoreAdminGet.mockResolvedValue(restDoc(expired));
    expect(await (await call({ phone: OWNER.phone })).json()).toEqual({ test: false });
  });

  it("answers false for any other customer", async () => {
    mocks.firestoreAdminGet.mockResolvedValue(restDoc(await buildTestModeState(OWNER)));
    const res = await call({ phone: "01000000000", email: "someone@example.com" });
    expect(await res.json()).toEqual({ test: false });
  });

  it("answers false when the state document does not exist yet", async () => {
    mocks.firestoreAdminGet.mockResolvedValue(null);
    expect(await (await call({ phone: OWNER.phone })).json()).toEqual({ test: false });
  });

  it("answers false when Firestore cannot be read (fail closed, order stays normal)", async () => {
    mocks.firestoreAdminGet.mockRejectedValue(new Error("FIREBASE_PROJECT_ID env var missing"));
    const res = await call({ phone: OWNER.phone });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ test: false });
  });

  it("answers false for a body that is not JSON", async () => {
    mocks.firestoreAdminGet.mockResolvedValue(restDoc(await buildTestModeState(OWNER)));
    const res = await POST(
      new Request("https://windeg.com/api/test-mode/check", { method: "POST", body: "not json" }),
    );
    expect(await res.json()).toEqual({ test: false });
  });

  it("returns the rate-limit response without reading Firestore", async () => {
    mocks.enforceRateLimit.mockResolvedValue(
      new Response(JSON.stringify({ error: "too_many_requests" }), { status: 429 }),
    );
    const res = await call({ phone: OWNER.phone });
    expect(res.status).toBe(429);
    expect(mocks.firestoreAdminGet).not.toHaveBeenCalled();
  });
});
