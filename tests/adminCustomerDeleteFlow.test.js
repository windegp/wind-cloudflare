// توجيه الحذف في صفحة العملاء: اختيار واحد = مسار مستند العميل، واتنين+ =
// الحذف العام. الاختيار الواحد عمره ما بيروح للحذف العام (وهو اللي بيرفض
// بسبب الطلبات السابقة).
import { describe, expect, it } from "vitest";
import {
  BULK_DELETE_ROUTE,
  deleteModeForSelection,
  singleDeleteRequest,
  singleDeleteTarget,
} from "@/lib/adminCustomerDeleteFlow";

describe("deleteModeForSelection", () => {
  it("routes one selected customer to the single-document flow", () => {
    expect(deleteModeForSelection(["a@x.com"])).toBe("single");
  });

  it("routes two or more to the bulk flow", () => {
    expect(deleteModeForSelection(["a@x.com", "b@x.com"])).toBe("bulk");
  });

  it("answers none when nothing is selected", () => {
    expect(deleteModeForSelection([])).toBe("none");
    expect(deleteModeForSelection()).toBe("none");
    expect(deleteModeForSelection(null)).toBe("none");
    expect(deleteModeForSelection([""])).toBe("none");
  });
});

describe("singleDeleteTarget", () => {
  it("prefers the email as the confirmation identifier", () => {
    expect(singleDeleteTarget({
      id: "01055351494", Email: "windegp@gmail.com", Phone: "+201055351494", "Total Orders": 3,
    })).toEqual({
      id: "01055351494",
      identifier: "windegp@gmail.com",
      name: "01055351494",
      orders: 3,
    });
  });

  it("falls back to the phone digits, then to the document id", () => {
    expect(singleDeleteTarget({ id: "x1", Phone: "+20 105 535 1494" }).identifier).toBe("201055351494");
    expect(singleDeleteTarget({ id: "WIND-12345678" }).identifier).toBe("WIND-12345678");
  });

  it("carries the order count for the confirmation copy but never as a refusal", () => {
    const target = singleDeleteTarget({ id: "a@x.com", Email: "a@x.com", "Total Orders": 7 });
    expect(target.orders).toBe(7);
    // الشكل ما فيهوش أي علامة رفض: الحذف بيمشي مهما كان عدد الطلبات
    expect(Object.keys(target).sort()).toEqual(["id", "identifier", "name", "orders"]);
  });

  it("returns null when there is nothing to confirm with", () => {
    expect(singleDeleteTarget(null)).toBeNull();
    expect(singleDeleteTarget({})).toBeNull();
  });

  it("uses the name when the document has one", () => {
    expect(singleDeleteTarget({
      id: "a@x.com", Email: "a@x.com", "First Name": "Islam", "Last Name": "A",
    }).name).toBe("Islam A");
  });
});

describe("singleDeleteRequest", () => {
  it("posts to the single-document route with the typed identifier", () => {
    const { url, init } = singleDeleteRequest({ id: "windegp@gmail.com", identifier: "windegp@gmail.com" });
    expect(url).toBe("/api/admin/customers/windegp%40gmail.com/delete");
    expect(init.method).toBe("POST");
    expect(init.headers["Content-Type"]).toBe("application/json");
    expect(JSON.parse(init.body)).toEqual({ identifier: "windegp@gmail.com" });
  });

  it("never targets the bulk route", () => {
    const { url } = singleDeleteRequest({ id: "a@x.com", identifier: "a@x.com" });
    expect(url).not.toContain(BULK_DELETE_ROUTE);
    expect(url).not.toContain("bulk-delete");
  });

  it("encodes ids that would otherwise change the path", () => {
    const { url } = singleDeleteRequest({ id: "a+b@x.com", identifier: "a+b@x.com" });
    expect(url).toBe("/api/admin/customers/a%2Bb%40x.com/delete");
  });
});
