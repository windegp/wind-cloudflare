// تصحيح هاتف طلب حقيقي: تلات مستندات في commit واحد + سطر تدقيق.
// الهاتف بيتقرا من `Orders` (الواتساب والحساب) ومن `WindCheckoutAttempts`
// (مرجع التتبع للطلب الـdurable). تعديل واحد من غير التاني بيسيب التتبع يرفض.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class OrderStoreError extends Error {
    constructor(code, status = 503) { super(code); this.code = code; this.status = status; }
  }
  return {
    OrderStoreError,
    verifyAdminPermission: vi.fn(),
    get: vi.fn(),
    getData: vi.fn(),
    query: vi.fn(),
    commit: vi.fn(),
  };
});

vi.mock("@/lib/verifyAdminIdToken", () => ({ verifyAdminPermission: mocks.verifyAdminPermission }));
vi.mock("@/lib/serverOrderStore", () => ({
  OrderStoreError: mocks.OrderStoreError,
  serverOrderStore: { get: mocks.get, getData: mocks.getData, query: mocks.query, commit: mocks.commit },
}));
vi.mock("@/lib/serverCheckoutPricing", () => ({
  CheckoutQuoteError: class extends Error {},
  createServerCheckoutQuote: vi.fn(),
}));

import { POST } from "@/app/api/admin/orders/[id]/edit/route";

const order = {
  Name: "WIND-D-abc",
  "Order Number": 1888,
  Phone: "01055351495",
  "Shipping Phone": "01055351495",
  "Alternate Phone": "",
  Email: "m@x.com",
  "Billing Name": "Islam",
  "Shipping Address1": "شارع 1",
  "Shipping City": "القاهرة",
  "Shipping Province": "القاهرة",
  "Financial Status": "pending",
  "Fulfillment Status": "prepared",
  data_source: "WIND_Web",
  "Payment Method": "cod",
  "Created at": "2026-12-29 11:57:05",
  Total: 1320,
  lineItems: [{ productTitle: "فستان", price: 1250, quantity: 1 }],
};

const call = (body) => POST(
  new Request("https://windeg.com/api/admin/orders/WIND-D-abc/edit", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer token" },
    body: JSON.stringify(body),
  }),
  { params: Promise.resolve({ id: "WIND-D-abc" }) },
);

const writesOf = (callIndex = 0) => mocks.commit.mock.calls[callIndex][0];

beforeEach(() => {
  mocks.get.mockReset();
  mocks.commit.mockReset();
  mocks.verifyAdminPermission.mockResolvedValue({ ok: true, uid: "admin-1", role: "admin", status: 200 });
  mocks.commit.mockResolvedValue({});
});

describe("تصحيح الهاتف من شاشة تعديل الطلب", () => {
  it("يكتب Orders و WindCheckoutAttempts وسطر التدقيق في commit واحد", async () => {
    mocks.get.mockImplementation(async (collection) =>
      collection === "WindCheckoutAttempts"
        ? { data: { orderId: "WIND-D-abc", orderNumber: 1888, customer: { phone: "01055351495", firstName: "Islam", email: "m@x.com" } }, version: "c1" }
        : { data: order, version: "v1" });
    const res = await call({ baseVersion: "v1", customer: { phone: "01055351494" }, reason: "تصحيح رقم العميل" });
    expect(res.status).toBe(200);
    const writes = writesOf();
    expect(writes).toHaveLength(3);

    const ordersWrite = writes.find((w) => w.collection === "Orders");
    expect(ordersWrite.data.Phone).toBe("01055351494");
    expect(ordersWrite.data["Shipping Phone"]).toBe("01055351494");
    expect(ordersWrite.version).toBe("v1");

    const canonical = writes.find((w) => w.collection === "WindCheckoutAttempts");
    expect(canonical.id).toBe("WIND-D-abc");
    expect(canonical.version).toBe("c1");
    expect(canonical.data.customer.phone).toBe("01055351494");
    // الخريطة كاملة: ما نفقدش حقول العميل التانية في المستند الأساسي.
    expect(canonical.data.customer.firstName).toBe("Islam");
    expect(canonical.data.customer.email).toBe("m@x.com");

    const audit = writes.find((w) => w.collection === "WindAdminAudit");
    expect(audit.data).toMatchObject({
      action: "customer_phone", orderId: "WIND-D-abc", field: "Phone",
      from: "01055351495", to: "01055351494", adminUid: "admin-1", adminRole: "admin",
      canonicalUpdated: true, reason: "تصحيح رقم العميل",
    });
    expect(audit.merge).toBe(false);
    expect(Number.isFinite(audit.data.atMs)).toBe(true);
    expect(typeof audit.data.at).toBe("string");
  });

  it("مستند المحاولة غايب: بيكتب الطلب والتدقيق، ويسجّل canonicalUpdated=false", async () => {
    mocks.get.mockImplementation(async (collection) =>
      collection === "WindCheckoutAttempts" ? null : { data: order, version: "v1" });
    const res = await call({ baseVersion: "v1", customer: { phone: "01055351494" } });
    expect(res.status).toBe(200);
    const writes = writesOf();
    expect(writes).toHaveLength(2);
    expect(writes.some((w) => w.collection === "WindCheckoutAttempts")).toBe(false);
    const audit = writes.find((w) => w.collection === "WindAdminAudit");
    expect(audit.data.canonicalUpdated).toBe(false);
    expect(audit.data.to).toBe("01055351494");
  });

  it("تعديل من غير هاتف ما بيكتبش تدقيق ولا مستند المحاولة", async () => {
    mocks.get.mockResolvedValue({ data: order, version: "v1" });
    const res = await call({ baseVersion: "v1", customer: { city: "الجيزة" } });
    expect(res.status).toBe(200);
    const writes = writesOf();
    expect(writes).toHaveLength(1);
    expect(writes[0].collection).toBe("Orders");
  });

  it("فشل الـcommit بيرجّع خطأ، فمافيش كتابة جزئية", async () => {
    mocks.get.mockImplementation(async (collection) =>
      collection === "WindCheckoutAttempts"
        ? { data: { customer: { phone: "01055351495" } }, version: "c1" }
        : { data: order, version: "v1" });
    mocks.commit.mockRejectedValue(new mocks.OrderStoreError("ORDER_STORAGE_UNAVAILABLE"));
    const res = await call({ baseVersion: "v1", customer: { phone: "01055351494" } });
    expect(res.status).toBe(500);
    expect(mocks.commit).toHaveBeenCalledTimes(1);
  });
});
