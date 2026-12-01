import { describe, expect, it } from "vitest";
import { encodeCommitWrites, OrderStoreError } from "@/lib/serverOrderStore";

// documentName() needs the env configured only through assertOrderStoreConfiguration,
// which encodeCommitWrites does not call — but documentName itself reads
// process.env.FIREBASE_PROJECT_ID. Set it for the duration of these tests.
process.env.FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || "wind-test-project";

describe("encodeCommitWrites", () => {
  it("encodes a create write with a must-not-exist precondition", () => {
    const [w] = encodeCommitWrites([
      { collection: "visitor_events", id: "abc_2026-12-01", create: true, data: { sessionId: "abc" } },
    ]);
    expect(w.currentDocument).toEqual({ exists: false });
    expect(w.update.name).toContain("/documents/visitor_events/abc_2026-12-01");
    expect(w.update.fields.sessionId).toEqual({ stringValue: "abc" });
  });

  it("encodes a transform write with dotted map field paths", () => {
    const [w] = encodeCommitWrites([
      {
        collection: "settings",
        id: "siteSettings",
        transform: [
          { fieldPath: "counters.visitors", increment: 1 },
          { fieldPath: "counters.visitorsSinceFix", increment: 1 },
        ],
      },
    ]);
    expect(w.transform.document).toContain("/documents/settings/siteSettings");
    expect(w.transform.fieldTransforms).toEqual([
      { fieldPath: "counters.visitors", increment: { integerValue: "1" } },
      { fieldPath: "counters.visitorsSinceFix", increment: { integerValue: "1" } },
    ]);
  });

  it("encodes the visitor_days daily counter", () => {
    const [w] = encodeCommitWrites([
      { collection: "visitor_days", id: "2026-12-01", transform: [{ fieldPath: "count", increment: 1 }] },
    ]);
    expect(w.transform.document).toContain("/documents/visitor_days/2026-12-01");
    expect(w.transform.fieldTransforms).toEqual([
      { fieldPath: "count", increment: { integerValue: "1" } },
    ]);
  });

  it("rejects invalid transforms", () => {
    expect(() => encodeCommitWrites([{ collection: "settings", id: "siteSettings", transform: [] }])).toThrow(OrderStoreError);
    expect(() =>
      encodeCommitWrites([{ collection: "settings", id: "siteSettings", transform: [{ fieldPath: "1bad", increment: 1 }] }]),
    ).toThrow(OrderStoreError);
    expect(() =>
      encodeCommitWrites([{ collection: "settings", id: "siteSettings", transform: [{ fieldPath: "a", increment: 0 }] }]),
    ).toThrow(OrderStoreError);
    expect(() =>
      encodeCommitWrites([{ collection: "settings", id: "siteSettings", transform: [{ fieldPath: "a", increment: 1.5 }] }]),
    ).toThrow(OrderStoreError);
  });

  it("keeps existing behavior: update writes still require a precondition", () => {
    expect(() => encodeCommitWrites([{ collection: "a", id: "b", data: {} }])).toThrow(OrderStoreError);
    expect(() => encodeCommitWrites([])).toThrow(OrderStoreError);
  });

  it("keeps existing merge behavior with masked fields", () => {
    const [w] = encodeCommitWrites([
      { collection: "settings", id: "siteSettings", version: "2026-12-01T00:00:00Z", merge: true, data: { menuItems: [1] } },
    ]);
    expect(w.currentDocument).toEqual({ updateTime: "2026-12-01T00:00:00Z" });
    expect(w.updateMask).toEqual({ fieldPaths: ["`menuItems`"] });
  });
});
