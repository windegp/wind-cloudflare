// Tests for the test-order window helpers. Pure functions only: hashing,
// window expiry and identity matching. Any doubt must resolve to "not a test
// order" so a real order keeps its normal tracking.
import { describe, expect, it } from "vitest";
import {
  DEFAULT_TEST_IDENTITIES,
  TEST_MODE_WINDOW_MS,
  buildTestModeState,
  evaluateTestOrder,
  isTestIdentity,
  normalizeTestEmail,
  normalizeTestPhone,
  testIdentityHashes,
  testModeIsActive,
  testModeRemainingMs,
  testPhoneKey,
} from "@/lib/testMode";

const NOW = Date.parse("2026-12-04T12:00:00Z");
const OWNER = { phone: "01055351494", email: "windegp@gmail.com" };

describe("test mode identities", () => {
  it("normalizes phone digits and email casing", () => {
    expect(normalizeTestPhone("+20 105 535 1494")).toBe("201055351494");
    expect(normalizeTestEmail("  WindEGP@Gmail.com ")).toBe("windegp@gmail.com");
    expect(normalizeTestPhone(null)).toBe("");
    expect(testPhoneKey("+20 105 535 1494")).toBe("1055351494");
    expect(testPhoneKey("01055351494")).toBe("1055351494");
    expect(normalizeTestEmail(undefined)).toBe("");
  });

  it("hashes identities without keeping the plain value", async () => {
    const { phoneHash, emailHash } = await testIdentityHashes(OWNER);
    expect(phoneHash).toMatch(/^[0-9a-f]{64}$/);
    expect(emailHash).toMatch(/^[0-9a-f]{64}$/);
    expect(phoneHash).not.toContain("01055351494");
    expect(emailHash).not.toContain("windegp");
    // Same input, same hash; different kind, different hash.
    const again = await testIdentityHashes(OWNER);
    expect(again).toEqual({ phoneHash, emailHash });
    const swapped = await testIdentityHashes({ phone: OWNER.email, email: OWNER.phone });
    expect(swapped.phoneHash).not.toBe(phoneHash);
  });

  it("treats the local 010... form and the international form as the same number", async () => {
    const local = await testIdentityHashes({ phone: "01055351494" });
    const international = await testIdentityHashes({ phone: "+20 105 535 1494" });
    const withCountryCode = await testIdentityHashes({ phone: "00201055351494" });
    expect(local.phoneHash).toBe(international.phoneHash);
    expect(local.phoneHash).toBe(withCountryCode.phoneHash);
  });
});

describe("test mode window", () => {
  it("builds a state that is open for 30 minutes from now", async () => {
    const state = await buildTestModeState({ ...OWNER, armedBy: "staff-1", now: NOW });
    expect(state.enabledUntil).toBe(NOW + TEST_MODE_WINDOW_MS);
    expect(state.armedBy).toBe("staff-1");
    expect(testModeIsActive(state, NOW)).toBe(true);
    expect(testModeIsActive(state, NOW + TEST_MODE_WINDOW_MS - 1)).toBe(true);
  });

  it("closes exactly at the deadline and for a cleared state", async () => {
    const state = await buildTestModeState({ ...OWNER, now: NOW });
    expect(testModeIsActive(state, NOW + TEST_MODE_WINDOW_MS)).toBe(false);
    expect(testModeIsActive({ enabledUntil: 0 }, NOW)).toBe(false);
    expect(testModeIsActive(null, NOW)).toBe(false);
    expect(testModeIsActive({ enabledUntil: "later" }, NOW)).toBe(false);
  });

  it("reports the remaining time, never negative", async () => {
    const state = await buildTestModeState({ ...OWNER, now: NOW });
    expect(testModeRemainingMs(state, NOW)).toBe(TEST_MODE_WINDOW_MS);
    expect(testModeRemainingMs(state, NOW + TEST_MODE_WINDOW_MS + 5000)).toBe(0);
    expect(testModeRemainingMs(null, NOW)).toBe(0);
  });
});

describe("matching an order to the test identity", () => {
  it("matches the armed phone and the armed email", async () => {
    const state = await buildTestModeState({ ...OWNER, now: NOW });
    expect(await isTestIdentity(state, { phone: "01055351494" })).toBe(true);
    expect(await isTestIdentity(state, { email: "WindEGP@gmail.com" })).toBe(true);
    expect(await isTestIdentity(state, { phone: "+201055351494" })).toBe(true);
    expect(await isTestIdentity(state, { phone: "01155351494" })).toBe(false);
  });

  it("does not match another customer, an empty identity or an empty state", async () => {
    const state = await buildTestModeState({ ...OWNER, now: NOW });
    expect(await isTestIdentity(state, { phone: "01000000000", email: "someone@example.com" })).toBe(false);
    expect(await isTestIdentity(state, {})).toBe(false);
    expect(await isTestIdentity(null, OWNER)).toBe(false);
    expect(await isTestIdentity({ enabledUntil: NOW + 1000 }, OWNER)).toBe(false);
  });

  it("needs both an open window and a matching identity", async () => {
    const state = await buildTestModeState({ ...OWNER, now: NOW });
    expect(await evaluateTestOrder(state, OWNER, NOW)).toBe(true);
    expect(await evaluateTestOrder(state, OWNER, NOW + TEST_MODE_WINDOW_MS + 1)).toBe(false);
    expect(await evaluateTestOrder(state, { phone: "01000000000" }, NOW)).toBe(false);
    expect(await evaluateTestOrder(null, OWNER, NOW)).toBe(false);
  });

  it("keeps the owner identity only in the default admin prefill, not in the state", async () => {
    const state = await buildTestModeState({ ...DEFAULT_TEST_IDENTITIES, now: NOW });
    const serialized = JSON.stringify(state);
    expect(serialized).not.toContain(DEFAULT_TEST_IDENTITIES.phone);
    expect(serialized).not.toContain(DEFAULT_TEST_IDENTITIES.email);
  });
});
