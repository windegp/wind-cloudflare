// Tests for the warnings shown after a manual order is created.
// The order always succeeds even when delivery or the Meta event fails, so the
// form has to say so instead of showing a clean green box.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { manualOrderButtonState, manualOrderWarnings } from "@/lib/manualOrderFeedback";

const cleanDelivery = { attempted: 4, sent: 4, failed: 0 };

function codes(warnings) {
  return warnings.map((warning) => warning.code);
}

describe("manualOrderWarnings", () => {
  it("says nothing when every delivery job and the Meta event succeeded", () => {
    expect(
      manualOrderWarnings({
        delivery: cleanDelivery,
        meta: { sent: true, status: 200, eventsReceived: 1 },
      }),
    ).toEqual([]);
  });

  it("warns when some delivery jobs failed and names the counts", () => {
    const warnings = manualOrderWarnings({
      delivery: { attempted: 4, sent: 2, failed: 2 },
      meta: { sent: true },
    });
    expect(codes(warnings)).toEqual(["delivery_incomplete"]);
    expect(warnings[0].message).toContain("2 من 4");
    expect(warnings[0].message).toContain("الطلب محفوظ");
  });

  it("warns when the Meta event was rejected", () => {
    const warnings = manualOrderWarnings({
      delivery: cleanDelivery,
      meta: { sent: false, status: 400, error: "meta_rejected" },
    });
    expect(codes(warnings)).toEqual(["meta_failed"]);
    expect(warnings[0].message).toContain("الطلب نفسه سليم");
  });

  it("names the missing token when Meta is not configured", () => {
    const warnings = manualOrderWarnings({
      delivery: cleanDelivery,
      meta: { sent: false, skipped: true, reason: "not_configured" },
    });
    expect(codes(warnings)).toEqual(["meta_not_configured"]);
    expect(warnings[0].message).toContain("FB_CONVERSIONS_TOKEN");
  });

  it("flags an order that Meta could not build a payload for", () => {
    expect(
      codes(manualOrderWarnings({ delivery: cleanDelivery, meta: { sent: false, reason: "invalid_order" } })),
    ).toEqual(["meta_invalid_order"]);
  });

  it("stays quiet on a replay: the event went out with the first create", () => {
    expect(
      manualOrderWarnings({
        delivery: { attempted: 0, sent: 0, failed: 0 },
        meta: { sent: false, skipped: true, reason: "replay" },
      }),
    ).toEqual([]);
  });

  it("reports both problems at once", () => {
    expect(
      codes(
        manualOrderWarnings({
          delivery: { attempted: 4, sent: 3, failed: 1 },
          meta: { sent: false, error: "meta_unreachable" },
        }),
      ),
    ).toEqual(["delivery_incomplete", "meta_failed"]);
  });

  it("copes with a response that carries no delivery or meta block", () => {
    expect(manualOrderWarnings({ orderId: "WIND-1", totals: { total: 100 } })).toEqual([]);
    expect(manualOrderWarnings(null)).toEqual([]);
    expect(manualOrderWarnings(undefined)).toEqual([]);
  });
});

describe("manualOrderButtonState", () => {
  it("is live before anything is created", () => {
    expect(manualOrderButtonState({})).toEqual({
      disabled: false,
      created: false,
      label: "إنشاء الطلب",
    });
  });

  it("locks while the request is in flight", () => {
    const state = manualOrderButtonState({ submitting: true });
    expect(state.disabled).toBe(true);
    expect(state.label).toContain("جاري");
  });

  it("stays locked after a successful create until the data changes", () => {
    const state = manualOrderButtonState({ result: { orderId: "WIND-1" } });
    expect(state.disabled).toBe(true);
    expect(state.created).toBe(true);
    expect(state.label).toContain("عدّل البيانات");
  });
});

// ربط الواجهة بالدالتين: مفيش @testing-library في المشروع، فبنقفل الربط
// نفسه بدل ما نختبر الـJSX. أي تغيير بيشيل التحذيرات أو يقفل الزر هيفشل هنا.
describe("form wiring", () => {
  const formSource = readFileSync(
    new URL("../src/app/admin/orders/new/ManualOrderForm.js", import.meta.url),
    "utf8",
  );
  const pageSource = readFileSync(
    new URL("../src/app/admin/orders/new/page.js", import.meta.url),
    "utf8",
  );

  it("renders the warnings from the shared helper inside the success box", () => {
    expect(formSource).toContain("manualOrderWarnings(result)");
    expect(formSource).toContain("warnings.map");
    expect(formSource).toContain("warning.message");
  });

  it("takes the button state from the shared helper", () => {
    expect(formSource).toContain("manualOrderButtonState({ submitting, result })");
    expect(formSource).toContain("disabled={button.disabled}");
    expect(formSource).toContain("{button.label}");
  });

  it("refuses a second create while a result is on screen", () => {
    expect(pageSource).toContain("if (submitting || result) return;");
  });

  it("re-arms the form with a new attempt key when the data changes after a create", () => {
    expect(pageSource).toContain("createdSnapshotRef.current = JSON.stringify");
    expect(pageSource).toContain("createdSnapshotRef.current = null;");
    expect(pageSource).toContain("setRequestId(newRequestId());");
  });
});
