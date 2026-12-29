// فهرس رقم الطلب مستند إضافي: لو غاب، التتبع ما يتقفلش على صاحب الطلب.
// السبب الحقيقي: رقم موجود على مستند الطلب، وفهرس الرقم ناقص ⇒ «لا يوجد طلب
// مطابق» لكل المداخل، مع إن الطلب موجود في صفحة الحساب.
import { beforeEach, describe, expect, it, vi } from "vitest";

const getMock = vi.hoisted(() => vi.fn());
const queryMock = vi.hoisted(() => vi.fn(async () => []));

vi.mock("@/lib/serverOrderStore", () => ({
  OrderStoreError: class extends Error {},
  serverOrderStore: {
    get: (...a) => getMock(...a),
    getData: async (...a) => {
      const record = await getMock(...a);
      return record ? record.data : null;
    },
    query: (...a) => queryMock(...a),
  },
}));
vi.mock("@/lib/apiGuards", async (orig) => ({ ...(await orig()), enforceRateLimit: vi.fn(async () => null) }));

const { POST } = await import("@/app/api/track-order/route");

const call = (body) => POST(new Request("https://windeg.com/api/track-order", {
  method: "POST",
  headers: { "Content-Type": "application/json", origin: "https://windeg.com" },
  body: JSON.stringify(body),
}));

const durableId = "WIND-D-a1b2c3d4-1234-4123-8123-123456789abc";
const row = {
  Name: "WIND-1750000000000-ab12",
  "Order Number": 1888,
  Phone: "+201055351494",
  "Financial Status": "pending",
  "Payment Method": "cod",
  "Created at": "2026-12-29 11:00:00",
  Total: 900,
  Currency: "EGP",
  lineItems: [{ productTitle: "حقيبة", quantity: 1 }],
};

beforeEach(() => {
  getMock.mockReset();
  queryMock.mockClear();
  queryMock.mockImplementation(async () => []);
});

describe("احتياطي فهرس الرقم", () => {
  it("يلاقي الطلب بالرقم لما الفهرس غايب", async () => {
    getMock.mockResolvedValue(null); // الفهرس مش موجود
    queryMock.mockImplementation(async () => [{ id: row.Name, data: row }]);
    const response = await call({ orderNumber: "1888", phone: "+201055351494" });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.found).toBe(true);
    expect(body.order.orderNumber).toBe("#1888");
    expect(queryMock).toHaveBeenCalledWith("Orders", {
      filters: [{ field: "Order Number", op: "EQUAL", value: 1888 }],
      limit: 1,
    });
    expect(JSON.stringify(body)).not.toContain("+201055351494");
  });

  it("نفس الرد لما الهاتف غلط: مفيش كشف وجود الرقم", async () => {
    getMock.mockResolvedValue(null);
    queryMock.mockImplementation(async () => [{ id: row.Name, data: row }]);
    const wrong = await call({ orderNumber: "1888", phone: "01099999999" });
    const absent = await call({ orderNumber: "1999", phone: "01099999999" });
    expect(wrong.status).toBe(404);
    expect(absent.status).toBe(404);
    expect(await wrong.json()).toEqual(await absent.json());
  });

  it("مستند الطلب الـdurable: هاتف المستند الأساسي هو المرجع مش الإسقاط", async () => {
    getMock.mockResolvedValue(null); // الفهرس غايب
    queryMock.mockImplementation(async () => [{ id: durableId, data: { ...row, Phone: "+201055351494" } }]);
    // المستند الأساسي فيه رقم تاني: الهاتف المطابق في الإسقاط مش كفاية.
    getMock.mockImplementation(async (collection, id) =>
      collection === "WindCheckoutAttempts" && id === durableId
        ? { data: { orderId: durableId, orderNumber: 1888, status: "confirmed", paymentMethod: "cod",
            customer: { phone: "01000000000" }, financials: { total: 900, currency: "EGP", lineItems: row.lineItems } } }
        : null);
    const response = await call({ orderNumber: "1888", phone: "+201055351494" });
    expect(response.status).toBe(404);
  });

  it("مستند الطلب الـdurable: بيمر من نفس التحقق بالهاتف الصح", async () => {
    getMock.mockResolvedValue(null);
    queryMock.mockImplementation(async () => [{ id: durableId, data: row }]);
    getMock.mockImplementation(async (collection, id) =>
      collection === "WindCheckoutAttempts" && id === durableId
        ? { data: { orderId: durableId, orderNumber: 1888, status: "confirmed", paymentMethod: "cod",
            customer: { phone: "+201055351494" }, financials: { total: 900, currency: "EGP", lineItems: row.lineItems } } }
        : null);
    const response = await call({ orderNumber: "1888", phone: "+201055351494" });
    expect(response.status).toBe(200);
    expect((await response.json()).order.orderNumber).toBe("#1888");
  });

  it("رقم مخزّن نصًّا في الفهرس بيتقري عادي بلا استعلام زيادة", async () => {
    getMock.mockImplementation(async (collection, id) =>
      collection === "WindCheckoutEffects" && id === "order_number_1888"
        ? { data: { orderNumber: "1888", orderId: row.Name } }
        : collection === "Orders" && id === row.Name ? { data: row } : null);
    const response = await call({ orderNumber: "1888", phone: "+201055351494" });
    expect(response.status).toBe(200);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("المسار السريع الشغّال ما بيعملش أي قراءة زيادة", async () => {
    getMock.mockImplementation(async (collection, id) =>
      collection === "WindCheckoutEffects" && id === "order_number_1888"
        ? { data: { orderNumber: 1888, orderId: row.Name } }
        : collection === "Orders" && id === row.Name ? { data: row } : null);
    const response = await call({ orderNumber: "1888", phone: "+201055351494" });
    expect(response.status).toBe(200);
    expect(queryMock).not.toHaveBeenCalled();
  });
});
