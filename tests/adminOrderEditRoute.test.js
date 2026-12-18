// Tests for POST /api/admin/orders/[id]/edit — recalculated-as-new-order flow.
// serverOrderStore + permission checks + createServerCheckoutQuote are mocked;
// the gates, staff-discount layer, shipping re-evaluation and settlement run
// for real.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class OrderStoreError extends Error {
    constructor(code, status = 503) {
      super(code);
      this.code = code;
      this.status = status;
    }
  }
  class CheckoutQuoteError extends Error {
    constructor(message, status = 400) {
      super(message);
      this.name = "CheckoutQuoteError";
      this.status = status;
    }
  }
  return {
    OrderStoreError,
    CheckoutQuoteError,
    verifyAdminPermission: vi.fn(),
    get: vi.fn(),
    getData: vi.fn(),
    query: vi.fn(),
    commit: vi.fn(),
    createServerCheckoutQuote: vi.fn(),
  };
});

vi.mock("@/lib/verifyAdminIdToken", () => ({
  verifyAdminPermission: mocks.verifyAdminPermission,
}));

vi.mock("@/lib/serverOrderStore", () => ({
  OrderStoreError: mocks.OrderStoreError,
  serverOrderStore: {
    get: mocks.get,
    getData: mocks.getData,
    query: mocks.query,
    commit: mocks.commit,
  },
}));

vi.mock("@/lib/serverCheckoutPricing", () => ({
  CheckoutQuoteError: mocks.CheckoutQuoteError,
  createServerCheckoutQuote: mocks.createServerCheckoutQuote,
}));

import { POST } from "@/app/api/admin/orders/[id]/edit/route";

const { OrderStoreError, CheckoutQuoteError } = mocks;

const ORDERS_AUTH = { ok: true, uid: "staff-1", role: "orders", status: 200 };
const ADMIN_AUTH = { ok: true, uid: "admin-1", role: "admin", status: 200 };

const PRODUCT_P1 = {
  title: "سويتر نصف سوستة",
  handle: "half-zipped-sweater",
  price: 795,
  compareAtPrice: 995,
  images: ["https://example.com/p1.jpg"],
  variants: [
    { option1Name: "Color", option1Value: "burgundy", option2Name: "Size", option2Value: "One Size", quantity: 5, inventoryStatus: "IN_STOCK" },
    { option1Name: "Color", option1Value: "baby blue", option2Name: "Size", option2Value: "One Size", quantity: 0, inventoryStatus: "OUT_OF_STOCK" },
  ],
};
const PRODUCT_P2 = {
  title: "هودي ميلتون",
  handle: "cloudy-melton-hoodie",
  price: 725,
  images: [],
  variants: [
    { option1Name: "Color", option1Value: "baby blue", option2Name: "Size", option2Value: "One Size", quantity: 3, inventoryStatus: "IN_STOCK" },
  ],
};

const PRODUCTS_BY_ID = {
  p1: PRODUCT_P1,
  "half-zipped-sweater": PRODUCT_P1,
  p2: PRODUCT_P2,
  "cloudy-melton-hoodie": PRODUCT_P2,
};

// الـ quote الوهمي: يسعّر من المنتجات الحالية مثل الدالة الحقيقية.
function quoteFromCart(cartItems, overrides = {}) {
  const items = cartItems.map((ci) => {
    const product = PRODUCTS_BY_ID[ci.id] || PRODUCTS_BY_ID[ci.productHandle] || {};
    return {
      id: product.handle || ci.id,
      productId: product.handle || ci.id,
      handle: product.handle || ci.id,
      productHandle: product.handle || ci.id,
      title: product.title || "منتج",
      price: Number(product.price) || 0,
      compareAtPrice: product.compareAtPrice ?? null,
      qty: Number(ci.qty) || 1,
      selectedColor: String(ci.selectedColor || ""),
      selectedSize: String(ci.selectedSize || ""),
      image: product.images?.[0] || "",
    };
  });
  const lineItems = items.map((item) => ({
    productId: item.productId,
    productHandle: item.productHandle,
    productTitle: item.title,
    name: item.title,
    price: item.price,
    quantity: item.qty,
    selectedColor: item.selectedColor,
    selectedSize: item.selectedSize,
    image: item.image,
  }));
  const subtotal = items.reduce((sum, item) => sum + item.price * item.qty, 0);
  const shipping = 60;
  return {
    subtotal,
    discount: 0,
    shipping,
    total: subtotal + shipping,
    discountSource: "none",
    appliedOffer: null,
    appliedPromo: null,
    discountLines: [],
    lineItems,
    cartItems: items,
    originalSubtotal: subtotal,
    productDiscountTotal: 0,
    customerChoiceGiftStatus: null,
    freeShipping: false,
    freeShippingByThreshold: false,
    freeShippingByPromo: false,
    freeShippingByBundle: false,
    freeShippingByRule: false,
    ...overrides,
  };
}

function baseOrder(overrides = {}) {
  return {
    data_source: "WIND_Web",
    "Fulfillment Status": "unfulfilled",
    "Payment Method": "cod",
    "Financial Status": "pending",
    Email: "customer@example.com",
    Phone: "01000000000",
    "Shipping Province": "القاهرة",
    Subtotal: 1590,
    Shipping: 60,
    Total: 1650,
    "Discount Amount": 0,
    "Discount Label": "",
    lineItems: [
      {
        productId: "p1",
        productHandle: "half-zipped-sweater",
        productTitle: "سويتر نصف سوستة",
        name: "سويتر نصف سوستة - One Size",
        price: 795,
        quantity: 2,
        selectedColor: "burgundy",
        selectedSize: "One Size",
        image: "",
      },
    ],
    ...overrides,
  };
}

// طلب «جاهز للشحن» وعنده شحنة بوسطة، مع منطقة بوسطة المحفوظة وقت الإنشاء.
const bostaOrder = (overrides = {}) =>
  baseOrder({
    "Fulfillment Status": "prepared",
    bostaTrackingNumber: "12345678",
    bostaDeliveryId: "delivery-1",
    bostaState: 21,
    bostaAreaCityId: "FceDyHXwpSYYF9zGW",
    bostaAreaZoneId: "zone-1",
    bostaAreaDistrictId: "district-1",
    ...overrides,
  });

const lineP1 = (quantity = 2, extra = {}) => ({
  productId: "p1",
  productHandle: "half-zipped-sweater",
  selectedColor: "burgundy",
  selectedSize: "One Size",
  quantity,
  lineDiscount: null,
  ...extra,
});

const lineP2 = (quantity = 1, extra = {}) => ({
  productId: "p2",
  productHandle: "cloudy-melton-hoodie",
  selectedColor: "baby blue",
  selectedSize: "One Size",
  quantity,
  lineDiscount: null,
  ...extra,
});

const call = (body, id = "WIND-26881-25") =>
  POST(
    new Request(`https://windeg.com/api/admin/orders/${encodeURIComponent(id)}/edit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );

function resetRouteMocks() {
  mocks.verifyAdminPermission.mockReset();
  mocks.get.mockReset();
  mocks.getData.mockReset();
  mocks.query.mockReset();
  mocks.commit.mockReset();
  mocks.createServerCheckoutQuote.mockReset();
  mocks.verifyAdminPermission.mockResolvedValue(ORDERS_AUTH);
  mocks.get.mockResolvedValue({ data: baseOrder(), version: "v1" });
  mocks.getData.mockImplementation(async (_collection, id) => PRODUCTS_BY_ID[id] || null);
  mocks.query.mockResolvedValue([]);
  mocks.commit.mockResolvedValue({});
  mocks.createServerCheckoutQuote.mockImplementation(async (input) =>
    quoteFromCart(input.cartItems),
  );
}

describe("POST /api/admin/orders/[id]/edit", () => {
  beforeEach(resetRouteMocks);

  it("rejects unauthenticated requests (401) without loading the order", async () => {
    mocks.verifyAdminPermission.mockResolvedValue({
      ok: false, reason: "missing_bearer_token", status: 401,
    });
    const res = await call({ baseVersion: "v1", lines: [lineP1(1)] });
    expect(res.status).toBe(401);
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it("rejects a role without orders.edit (403)", async () => {
    mocks.verifyAdminPermission.mockResolvedValue({
      ok: false, reason: "forbidden_missing_permission", status: 403,
    });
    const res = await call({ baseVersion: "v1", lines: [lineP1(1)] });
    expect(res.status).toBe(403);
  });

  it("returns 404 when the order does not exist", async () => {
    mocks.get.mockResolvedValue(null);
    const res = await call({ baseVersion: "v1", lines: [lineP1(1)] });
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("order_not_found");
  });

  it("refuses Shopify-imported orders", async () => {
    mocks.get.mockResolvedValue({
      data: baseOrder({ data_source: "Shopify_Import" }),
      version: "v1",
    });
    const res = await call({ baseVersion: "v1", lines: [lineP1(1)] });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("order_not_editable_source");
  });

  it("refuses orders past prepared", async () => {
    for (const status of ["shipped", "delivered", "cancelled"]) {
      mocks.get.mockResolvedValue({
        data: baseOrder({ "Fulfillment Status": status }),
        version: "v1",
      });
      const res = await call({ baseVersion: "v1", lines: [lineP1(1)] });
      expect(res.status).toBe(403);
      expect((await res.json()).error).toBe("order_not_editable_status");
    }
  });

  it("keeps items and prices locked once the order is prepared", async () => {
    mocks.get.mockResolvedValue({
      data: baseOrder({ "Fulfillment Status": "prepared" }),
      version: "v1",
    });
    const res = await call({ baseVersion: "v1", lines: [lineP1(1)] });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("order_edit_customer_only");
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("saves a customer-only edit on a prepared order without touching totals", async () => {
    mocks.get.mockResolvedValue({
      data: baseOrder({ "Fulfillment Status": "prepared" }),
      version: "v1",
    });
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const res = await call({
      baseVersion: "v1",
      customer: { phone: "01000000001" },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.customerOnly).toBe(true);
    expect(body.bostaUpdated).toBe(false);
    const written = mocks.commit.mock.calls[0][0][0].data;
    expect(written.Phone).toBe("01000000001");
    expect(written["Shipping Phone"]).toBe("01000000001");
    expect(written.Total).toBeUndefined();
    expect(written.lineItems).toBeUndefined();
    expect(written.Subtotal).toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("refuses a governorate change on a prepared order", async () => {
    mocks.get.mockResolvedValue({
      data: baseOrder({ "Fulfillment Status": "prepared" }),
      version: "v1",
    });
    const res = await call({ baseVersion: "v1", customer: { province: "الجيزة" } });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("order_edit_shipping_area_locked");
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("pushes a customer edit to the existing Bosta shipment once", async () => {
    mocks.get.mockResolvedValue({ data: bostaOrder({ bostaState: 21 }), version: "v1" });
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ success: true, data: { message: "updated" } }),
    });
    vi.stubGlobal("fetch", fetchSpy);
    process.env.BOSTA_API_KEY = "test-key";
    const res = await call({
      baseVersion: "v1",
      customer: { name: "منى أحمد", phone: "01000000002", address1: "١٢ شارع جديدة" },
    });
    expect(res.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe("https://app.bosta.co/api/v2/deliveries/business/12345678");
    expect(init.method).toBe("PUT");
    const payload = JSON.parse(init.body);
    expect(payload.receiver.firstName).toBe("منى");
    expect(payload.receiver.lastName).toBe("أحمد");
    expect(payload.receiver.phone).toBe("01000000002");
    expect(payload.dropOffAddress.firstLine).toBe("١٢ شارع جديدة");
    expect(payload.dropOffAddress.city).toBe("Cairo");
    expect(payload.dropOffAddress.districtId).toBe("district-1");
    // مفيش cod ولا مرجع شحنة في التعديل
    expect(payload.cod).toBeUndefined();
    expect(payload.businessReference).toBeUndefined();
    expect(mocks.commit).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
    delete process.env.BOSTA_API_KEY;
  });

  it("does not save locally when Bosta rejects the edit", async () => {
    mocks.get.mockResolvedValue({ data: bostaOrder({ bostaState: 30 }), version: "v1" });
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ success: false, errorCode: 3020 }),
    });
    vi.stubGlobal("fetch", fetchSpy);
    process.env.BOSTA_API_KEY = "test-key";
    const res = await call({ baseVersion: "v1", customer: { phone: "01000000003" } });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toBe("bosta_update_rejected");
    expect(body.bostaState).toBe(30);
    expect(mocks.commit).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    delete process.env.BOSTA_API_KEY;
  });

  it("does not save locally when the Bosta call fails", async () => {
    mocks.get.mockResolvedValue({ data: bostaOrder({ bostaState: 21 }), version: "v1" });
    const fetchSpy = vi.fn().mockRejectedValue(new Error("network down"));
    vi.stubGlobal("fetch", fetchSpy);
    process.env.BOSTA_API_KEY = "test-key";
    const res = await call({ baseVersion: "v1", customer: { phone: "01000000004" } });
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe("bosta_update_unavailable");
    expect(mocks.commit).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    delete process.env.BOSTA_API_KEY;
  });

  it("refuses the Bosta push once the shipment is out for delivery", async () => {
    mocks.get.mockResolvedValue({ data: bostaOrder({ bostaState: 43 }), version: "v1" });
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    process.env.BOSTA_API_KEY = "test-key";
    const res = await call({ baseVersion: "v1", customer: { phone: "01000000005" } });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toBe("bosta_update_rejected");
    expect(body.bostaState).toBe(43);
    expect(body.bostaStateLabel).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(mocks.commit).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    delete process.env.BOSTA_API_KEY;
  });

  it("needs no Bosta call when the edit changes no customer field", async () => {
    mocks.get.mockResolvedValue({ data: bostaOrder({ bostaState: 21 }), version: "v1" });
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const res = await call({ baseVersion: "v1", customer: {} });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("order_edit_no_customer_changes");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(mocks.commit).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("edits customer fields on a shipped order whose Bosta shipment still allows edits", async () => {
    mocks.get.mockResolvedValue({
      data: bostaOrder({ "Fulfillment Status": "shipped", bostaState: 24 }),
      version: "v1",
    });
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ success: true, data: { message: "updated" } }),
    });
    vi.stubGlobal("fetch", fetchSpy);
    process.env.BOSTA_API_KEY = "test-key";
    const res = await call({ baseVersion: "v1", customer: { phone: "01000000006" } });
    expect(res.status).toBe(200);
    expect((await res.json()).customerOnly).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][0]).toBe(
      "https://app.bosta.co/api/v2/deliveries/business/12345678",
    );
    expect(mocks.commit).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
    delete process.env.BOSTA_API_KEY;
  });

  it("records bostaUpdated only when the Bosta PUT actually succeeded", async () => {
    mocks.get.mockResolvedValue({ data: bostaOrder({ bostaState: 21 }), version: "v1" });
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ success: true, data: {} }),
    });
    vi.stubGlobal("fetch", fetchSpy);
    process.env.BOSTA_API_KEY = "test-key";
    const res = await call({ baseVersion: "v1", customer: { phone: "01000000007" } });
    expect(res.status).toBe(200);
    expect((await res.json()).bostaUpdated).toBe(true);
    const written = mocks.commit.mock.calls[0][0][0].data;
    expect(written.editHistory.at(-1).bostaUpdated).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
    delete process.env.BOSTA_API_KEY;
  });

  it("does not claim a Bosta update when the order has no tracking number", async () => {
    mocks.get.mockResolvedValue({
      data: bostaOrder({
        "Fulfillment Status": "shipped",
        bostaTrackingNumber: "",
        bostaDeliveryId: "delivery-1",
        bostaState: 21,
      }),
      version: "v1",
    });
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    process.env.BOSTA_API_KEY = "test-key";
    const res = await call({ baseVersion: "v1", customer: { phone: "01000000008" } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.customerOnly).toBe(true);
    expect(body.bostaUpdated).toBe(false);
    const written = mocks.commit.mock.calls[0][0][0].data;
    expect(written.Phone).toBe("01000000008");
    expect(written.editHistory.at(-1).bostaUpdated).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    delete process.env.BOSTA_API_KEY;
  });

  it("refuses a shipped order whose Bosta state forbids edits", async () => {
    for (const state of [43, 45, 46]) {
      mocks.get.mockResolvedValue({
        data: bostaOrder({ "Fulfillment Status": "shipped", bostaState: state }),
        version: "v1",
      });
      const fetchSpy = vi.fn();
      vi.stubGlobal("fetch", fetchSpy);
      const res = await call({ baseVersion: "v1", customer: { phone: "01000000007" } });
      expect(res.status).toBe(403);
      expect((await res.json()).error).toBe("order_not_editable_status");
      expect(fetchSpy).not.toHaveBeenCalled();
      vi.unstubAllGlobals();
    }
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("refuses a shipped order that has no shipment at all", async () => {
    mocks.get.mockResolvedValue({
      data: baseOrder({ "Fulfillment Status": "shipped" }),
      version: "v1",
    });
    const res = await call({ baseVersion: "v1", customer: { phone: "01000000008" } });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("order_not_editable_status");
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("refuses delivered orders even when they carry a Bosta shipment", async () => {
    mocks.get.mockResolvedValue({
      data: bostaOrder({ "Fulfillment Status": "delivered", bostaState: 21 }),
      version: "v1",
    });
    const res = await call({ baseVersion: "v1", customer: { phone: "01000000009" } });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("order_not_editable_status");
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("forwards Shipping Address2 to Bosta with the street line", async () => {
    mocks.get.mockResolvedValue({
      data: bostaOrder({ bostaState: 21, "Shipping Address1": "15 شارع 9، المعادي" }),
      version: "v1",
    });
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ success: true, data: {} }),
    });
    vi.stubGlobal("fetch", fetchSpy);
    process.env.BOSTA_API_KEY = "test-key";
    const res = await call({
      baseVersion: "v1",
      customer: { address2: "الدور الثالث، شقة ٧" },
    });
    expect(res.status).toBe(200);
    const payload = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(payload.dropOffAddress.firstLine).toContain("الدور الثالث، شقة ٧");
    expect(payload.dropOffAddress.firstLine).toContain("15 شارع 9");
    vi.unstubAllGlobals();
    delete process.env.BOSTA_API_KEY;
  });

  it("refuses a full edit on an order that already has a Bosta shipment", async () => {
    mocks.get.mockResolvedValue({
      data: bostaOrder({ "Fulfillment Status": "unfulfilled" }),
      version: "v1",
    });
    const res = await call({ baseVersion: "v1", lines: [lineP1(1)] });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("order_already_with_shipper");
  });

  it("refuses an order already submitted to Magex", async () => {
    mocks.get.mockResolvedValue({
      data: baseOrder({ magexSubmittedAt: "2026-11-30 10:00:00" }),
      version: "v1",
    });
    const res = await call({ baseVersion: "v1", lines: [lineP1(1)] });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("order_already_with_shipper");
  });

  it("refuses bundle orders", async () => {
    mocks.get.mockResolvedValue({
      data: baseOrder({
        lineItems: [
          { ...baseOrder().lineItems[0], bundleGroupId: "b1", bundleRole: "parent" },
        ],
      }),
      version: "v1",
    });
    const res = await call({ baseVersion: "v1", lines: [lineP1(1)] });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("order_has_bundle");
  });

  it("refuses a stale baseVersion without writing (409)", async () => {
    const res = await call({ baseVersion: "stale", lines: [lineP1(1)] });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("order_write_conflict");
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("recalculates through the checkout quote and writes its totals", async () => {
    const res = await call({ baseVersion: "v1", lines: [lineP1(1)] });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.oldTotal).toBe(1650);
    expect(body.newTotal).toBe(855); // 795 + 60 shipping
    expect(body.settlement).toBe("cod_less");
    expect(body.settlementAmount).toBe(795);
    // الـ quote اتنادى بسلة السطور المعدَّلة وهوية العميل من الطلب
    const quoteInput = mocks.createServerCheckoutQuote.mock.calls[0][0];
    expect(quoteInput.cartItems).toHaveLength(1);
    expect(quoteInput.cartItems[0]).toMatchObject({ id: "p1", qty: 1 });
    expect(quoteInput.customerEmail).toBe("customer@example.com");
    expect(quoteInput.governorate).toBe("القاهرة");
    expect(quoteInput.offersEnvironment).toBe("production");
    expect(quoteInput.promoCode).toBe("");
    const write = mocks.commit.mock.calls[0][0][0];
    expect(write.collection).toBe("Orders");
    expect(write.version).toBe("v1");
    expect(write.merge).toBe(true);
    expect(write.data.Total).toBe(855);
    expect(write.data.Subtotal).toBe(795);
    expect(write.data.Shipping).toBe(60);
    expect(write.data.lineItems).toHaveLength(1);
    expect(write.data.editHistory).toHaveLength(1);
    expect(write.data.editHistory[0]).toMatchObject({
      by: "staff-1",
      byRole: "orders",
      oldTotal: 1650,
      newTotal: 855,
      recalculated: true,
      settlement: "cod_less",
    });
    expect(write.data["Edit Context"]).toMatchObject({
      recalculated: true,
      settlement: "cod_less",
    });
  });

  it("preview mode computes without writing", async () => {
    const res = await call({ baseVersion: "v1", preview: true, lines: [lineP1(1)] });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.preview.total).toBe(855);
    expect(body.preview.oldTotal).toBe(1650);
    expect(body.preview.settlement).toBe("cod_less");
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("passes a staff-typed promo code and gift selections to the quote", async () => {
    const offerGiftSelections = { "offer-gift:o1:p1": { productId: "p1", productHandle: "half-zipped-sweater", selectedColor: "burgundy", selectedSize: "One Size" } };
    const customerChoiceGiftSelections = [
      { selectionId: "s1", id: "p2", selectedColor: "baby blue", selectedSize: "One Size" },
    ];
    const res = await call({
      baseVersion: "v1",
      lines: [lineP1(2)],
      promoCode: "VIP10",
      offerGiftSelections,
      customerChoiceGiftSelections,
    });
    expect(res.status).toBe(200);
    const quoteInput = mocks.createServerCheckoutQuote.mock.calls[0][0];
    expect(quoteInput.promoCode).toBe("VIP10");
    expect(quoteInput.offerGiftSelections).toEqual(offerGiftSelections);
    expect(quoteInput.customerChoiceGiftSelections).toEqual(customerChoiceGiftSelections);
  });

  it("applies staff line discounts to paid lines but never to gift lines", async () => {
    mocks.createServerCheckoutQuote.mockImplementation(async (input) =>
      quoteFromCart(input.cartItems, {
        lineItems: [
          {
            productId: "p1", productHandle: "half-zipped-sweater",
            productTitle: "سويتر نصف سوستة", name: "سويتر", price: 795,
            quantity: 3, selectedColor: "burgundy", selectedSize: "One Size",
          },
          {
            productId: "p1", productHandle: "half-zipped-sweater",
            productTitle: "سويتر نصف سوستة", name: "سويتر", price: 0,
            quantity: 1, selectedColor: "pink", selectedSize: "One Size",
            isOfferBenefit: true, isFree: true, isAutoAddedOfferGift: true,
          },
        ],
        subtotal: 2385,
        discount: 795,
        shipping: 60,
        total: 1650,
      }),
    );
    const res = await call({
      baseVersion: "v1",
      lines: [lineP1(3, { lineDiscount: { type: "percent", value: 10 } })],
    });
    expect(res.status).toBe(200);
    const write = mocks.commit.mock.calls[0][0][0];
    const paid = write.data.lineItems.find((l) => !l.isOfferBenefit);
    const gift = write.data.lineItems.find((l) => l.isOfferBenefit);
    expect(paid.price).toBe(715.5); // 795 - 10%
    expect(paid.staffUnitDiscount).toBe(79.5);
    expect(gift.price).toBe(0); // الهدية لا تُخصم
    expect(gift.staffUnitDiscount).toBeUndefined();
  });



  it("passes line images and gift-selection images through to the quote (color image fix)", async () => {
    // نفس تعاقد سلة الموقع: صورة السطر (صورة اللون المختار) تصل لمحرك الأسعار
    // فتُحفظ في سطور الطلب بدل السقوط على الصورة الافتراضية.
    const res = await call({
      baseVersion: "v1",
      lines: [
        lineP1(1, { image: "https://cdn.example/burgundy.jpg" }),
        lineP2(1, { image: "https://cdn.example/baby-blue.jpg" }),
      ],
      offerGiftSelections: {
        "offer1::half-zipped-sweater": {
          productId: "p1",
          productHandle: "half-zipped-sweater",
          selectedColor: "burgundy",
          selectedSize: "One Size",
          image: "https://cdn.example/gift-burgundy.jpg",
        },
      },
      customerChoiceGiftSelections: [
        {
          selectionId: "sel1",
          id: "p2",
          selectedColor: "baby blue",
          selectedSize: "One Size",
          image: "https://cdn.example/choice-blue.jpg",
        },
      ],
    });
    expect(res.status).toBe(200);
    const quoteInput = mocks.createServerCheckoutQuote.mock.calls[0][0];
    expect(quoteInput.cartItems.map((ci) => ci.image)).toEqual([
      "https://cdn.example/burgundy.jpg",
      "https://cdn.example/baby-blue.jpg",
    ]);
    expect(quoteInput.offerGiftSelections["offer1::half-zipped-sweater"].image).toBe(
      "https://cdn.example/gift-burgundy.jpg",
    );
    expect(quoteInput.customerChoiceGiftSelections[0].image).toBe(
      "https://cdn.example/choice-blue.jpg",
    );
  });

  it("applies staff discounts to discounted-but-paid offer lines (regression: isOfferBenefit !== gift)", async () => {
    // وحدة مدفوعة أخذت خصم عرض (isOfferBenefit=true, isFree=false) ليست هدية —
    // خصم الموظف يجب أن يطولها مثل أي سطر مدفوع.
    const discountedPaidLine = {
      productId: "p2",
      productHandle: "cloudy-melton-hoodie",
      productTitle: "هودي ميلتون",
      name: "هودي ميلتون - One Size",
      price: 477,
      quantity: 1,
      selectedColor: "baby blue",
      selectedSize: "One Size",
      isOfferBenefit: true,
      isFree: false,
    };
    mocks.createServerCheckoutQuote.mockImplementation(async (input) =>
      quoteFromCart(input.cartItems, {
        lineItems: [
          {
            productId: "p1",
            productHandle: "half-zipped-sweater",
            productTitle: "سويتر نصف سوستة",
            name: "سويتر نصف سوستة - One Size",
            price: 795,
            quantity: 1,
            selectedColor: "burgundy",
            selectedSize: "One Size",
          },
          discountedPaidLine,
        ],
      }),
    );
    const res = await call({
      baseVersion: "v1",
      lines: [
        lineP1(1),
        lineP2(1, { lineDiscount: { type: "fixed", value: 100 } }),
      ],
    });
    expect(res.status).toBe(200);
    const write = mocks.commit.mock.calls[0][0][0];
    const p2 = write.data.lineItems.find((l) => l.productId === "p2");
    // 477 − 100 خصم موظف = 377 — السطر المدفوع المخفَّض بالعرض يُخصم مثل غيره
    expect(p2.price).toBe(377);
    expect(p2.staffUnitDiscount).toBe(100);
    expect(p2.isOfferBenefit).toBe(true);
  });

  it("counts discounted paid units in the availability baseline", async () => {
    // الطلب الأصلي: قطعة p2 مدفوعة مخفَّضة بعرض. زيادتها إلى 2 تُقارن بالأساس 1
    // (وليس 0) — الفحص يطلب الكمية الجديدة فقط فوق الأصلية.
    mocks.get.mockResolvedValue({
      data: baseOrder({
        lineItems: [
          {
            productId: "p1",
            productHandle: "half-zipped-sweater",
            productTitle: "سويتر نصف سوستة",
            price: 795,
            quantity: 1,
            selectedColor: "burgundy",
            selectedSize: "One Size",
          },
          {
            productId: "p2",
            productHandle: "cloudy-melton-hoodie",
            productTitle: "هودي ميلتون",
            price: 477,
            quantity: 1,
            selectedColor: "baby blue",
            selectedSize: "One Size",
            isOfferBenefit: true,
            isFree: false,
          },
        ],
      }),
      version: "v1",
    });
    // نفس الكمية الأصلية (1) — لا فحص توافر إطلاقًا رغم علم isOfferBenefit
    const res = await call({
      baseVersion: "v1",
      lines: [lineP1(1), lineP2(1)],
    });
    expect(res.status).toBe(200);
  });

  it("re-evaluates the free-shipping threshold after staff discounts", async () => {
    // الطلب الأصلي فوق حد الشحن المجاني (2000) — خصم يدوي ينزله تحت الحد.
    mocks.getData.mockImplementation(async (collection, id) => {
      if (collection === "settings" && id === "siteSettings") {
        return {
          promotions: {
            freeShippingThreshold: 2000,
            shippingCostByGovernorate: { "القاهرة": 80 },
          },
        };
      }
      return PRODUCTS_BY_ID[id] || null;
    });
    mocks.createServerCheckoutQuote.mockImplementation(async (input) =>
      quoteFromCart(input.cartItems, {
        shipping: 0,
        freeShipping: true,
        freeShippingByThreshold: true,
      }),
    );
    const res = await call({
      baseVersion: "v1",
      lines: [lineP1(2, { lineDiscount: { type: "fixed", value: 300 } })],
    });
    expect(res.status).toBe(200);
    const write = mocks.commit.mock.calls[0][0][0];
    // subtotal 1590 − خصم يدوي 600 = 990 < 2000 → الشحن يُحسب من جديد
    expect(write.data.Shipping).toBe(80);
    expect(write.data.Total).toBe(1590 - 600 + 80);
  });

  it("frees shipping when staff discounts keep the total over the threshold", async () => {
    mocks.getData.mockImplementation(async (collection, id) => {
      if (collection === "settings" && id === "siteSettings") {
        return {
          promotions: {
            freeShippingThreshold: 1000,
            shippingCostByGovernorate: { "القاهرة": 80 },
          },
        };
      }
      return PRODUCTS_BY_ID[id] || null;
    });
    // الـ quote نفسه حسب الشحن 60 (الحد لم يتحقق بخصومات العروض فقط = 0)
    const res = await call({
      baseVersion: "v1",
      lines: [lineP1(2)],
      orderDiscount: { type: "percent", value: 10 },
    });
    expect(res.status).toBe(200);
    const write = mocks.commit.mock.calls[0][0][0];
    // 1590 − 159 = 1431 ≥ 1000 → شحن مجاني بعد الخصم اليدوي
    expect(write.data.Shipping).toBe(0);
    expect(write.data.Total).toBe(1431);
  });

  it("online-paid orders require explicit settlement confirmation when the total changes", async () => {
    mocks.get.mockResolvedValue({
      data: baseOrder({ "Payment Method": "card", Total: 1650 }),
      version: "v1",
    });
    const res = await call({ baseVersion: "v1", lines: [lineP1(1)] });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("online_settlement_confirmation_required");
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("saves online-paid edits after confirmation and logs the manual settlement", async () => {
    mocks.get.mockResolvedValue({
      data: baseOrder({ "Payment Method": "card", Total: 1650 }),
      version: "v1",
    });
    const res = await call({
      baseVersion: "v1",
      lines: [lineP1(1)],
      confirmOnlineSettlement: true,
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.settlement).toBe("online_refund");
    expect(body.settlementAmount).toBe(795);
    const write = mocks.commit.mock.calls[0][0][0];
    expect(write.data.editHistory[0]).toMatchObject({
      settlement: "online_refund",
      settlementAmount: 795,
      onlineSettlementConfirmed: true,
    });
  });

  it("online-paid same-total edits need no confirmation", async () => {
    mocks.get.mockResolvedValue({
      data: baseOrder({ "Payment Method": "card", Total: 855 }),
      version: "v1",
    });
    const res = await call({ baseVersion: "v1", lines: [lineP1(1)] });
    expect(res.status).toBe(200);
    expect((await res.json()).settlement).toBe("online_unchanged");
  });

  it("enforces the manual total override: cap, reason and owner/admin only", async () => {
    // موظف الطلبات ممنوع من التجاوز
    let res = await call({
      baseVersion: "v1", lines: [lineP1(1)], manualTotal: 800, manualTotalReason: "خصم شفوي",
    });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("manual_override_forbidden");

    mocks.verifyAdminPermission.mockResolvedValue(ADMIN_AUTH);
    // الزيادة ممنوعة
    res = await call({
      baseVersion: "v1", lines: [lineP1(1)], manualTotal: 900, manualTotalReason: "x",
    });
    expect((await res.json()).error).toBe("manual_override_increase_forbidden");
    // السبب إجباري
    res = await call({
      baseVersion: "v1", lines: [lineP1(1)], manualTotal: 800, manualTotalReason: " ",
    });
    expect((await res.json()).error).toBe("manual_override_reason_required");
    // السقف 200
    res = await call({
      baseVersion: "v1", lines: [lineP1(1)], manualTotal: 600, manualTotalReason: "خصم شفوي",
    });
    expect((await res.json()).error).toBe("manual_override_cap_exceeded");
    // تجاوز صالح
    res = await call({
      baseVersion: "v1", lines: [lineP1(1)], manualTotal: 700, manualTotalReason: "خصم شفوي",
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.newTotal).toBe(700);
    const write = mocks.commit.mock.calls[0][0][0];
    expect(write.data["Manual Total Override"]).toMatchObject({ amount: 155, by: "admin-1" });
  });

  it("refuses deleting all lines", async () => {
    const res = await call({ baseVersion: "v1", lines: [] });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("invalid_edit_payload");
  });

  it("refuses an unknown product, an unknown variant and unavailable stock", async () => {
    let res = await call({
      baseVersion: "v1",
      lines: [lineP1(2), { ...lineP2(1), productId: "missing", productHandle: "missing" }],
    });
    expect((await res.json()).error).toBe("product_not_found");

    res = await call({
      baseVersion: "v1",
      lines: [lineP1(2), lineP2(1, { selectedColor: "black" })],
    });
    expect((await res.json()).error).toBe("variant_not_found");

    res = await call({
      baseVersion: "v1",
      lines: [lineP1(2), lineP2(99)],
    });
    expect((await res.json()).error).toBe("variant_insufficient_stock");
  });

  it("maps quote rejection to quote_rejected with the Arabic message", async () => {
    mocks.createServerCheckoutQuote.mockRejectedValue(
      new CheckoutQuoteError("لون أو مقاس الهدية المجانية لم يعد متاحاً. اختر خياراً آخر.", 409),
    );
    const res = await call({ baseVersion: "v1", lines: [lineP1(1)] });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toBe("quote_rejected");
    expect(body.message).toContain("الهدية");
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("maps a concurrent-write conflict from the store to 409", async () => {
    mocks.commit.mockRejectedValue(new OrderStoreError("ORDER_WRITE_CONFLICT", 409));
    const res = await call({ baseVersion: "v1", lines: [lineP1(1)] });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("order_write_conflict");
  });

  it("returns 500 order_edit_failed when the store write fails", async () => {
    mocks.commit.mockRejectedValue(new Error("boom"));
    const res = await call({ baseVersion: "v1", lines: [lineP1(1)] });
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("order_edit_failed");
  });

  it("lists eligible select-gift offers in preview with the required gift count", async () => {
    mocks.query.mockImplementation(async (collection) => {
      if (collection === "offers") {
        return [
          {
            id: "offer-gift-1",
            data: {
              type: "buy_x_get_y_select_gift",
              name: "اشتري ٢ واختار هدية",
              active: true,
              environment: "production",
              purchaseProductIds: ["half-zipped-sweater"],
              giftProductIds: ["cloudy-melton-hoodie"],
              config: { buyQty: 2, getQty: 1 },
            },
          },
        ];
      }
      return [];
    });
    const res = await call({ baseVersion: "v1", preview: true, lines: [lineP1(2)] });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.preview.eligibleSelectGiftOffers).toHaveLength(1);
    expect(body.preview.eligibleSelectGiftOffers[0]).toMatchObject({
      id: "offer-gift-1",
      requiredGiftQty: 1,
      satisfied: false,
      giftProductIds: ["cloudy-melton-hoodie"],
    });
    // مع اختيار هدية واحدة يصبح العرض مكتملًا
    const res2 = await call({
      baseVersion: "v1",
      preview: true,
      lines: [lineP1(2)],
      customerChoiceGiftSelections: [
        { selectionId: "s1", id: "p2", selectedColor: "baby blue", selectedSize: "One Size" },
      ],
    });
    const body2 = await res2.json();
    expect(body2.preview.eligibleSelectGiftOffers[0].satisfied).toBe(true);
  });
});

describe("gift selection availability (admin edit only)", () => {
  beforeEach(() => {
    mocks.verifyAdminPermission.mockReset();
    mocks.get.mockReset();
    mocks.getData.mockReset();
    mocks.query.mockReset();
    mocks.commit.mockReset();
    mocks.createServerCheckoutQuote.mockReset();
    mocks.verifyAdminPermission.mockResolvedValue(ORDERS_AUTH);
    mocks.get.mockResolvedValue({ data: baseOrder(), version: "v1" });
    mocks.getData.mockImplementation(async (_collection, id) => PRODUCTS_BY_ID[id] || null);
    mocks.query.mockResolvedValue([]);
    mocks.commit.mockResolvedValue({});
    mocks.createServerCheckoutQuote.mockImplementation(async (input) =>
      quoteFromCart(input.cartItems),
    );
  });
  // طلب فيه هدية تلقائية أصلية لونها baby blue (نفد مخزونه: OUT_OF_STOCK/0)
  const orderWithAutoGift = (giftColor = "baby blue") =>
    baseOrder({
      lineItems: [
        ...baseOrder().lineItems,
        {
          productId: "p1",
          productHandle: "half-zipped-sweater",
          productTitle: "سويتر نصف سوستة",
          price: 0,
          quantity: 1,
          selectedColor: giftColor,
          selectedSize: "One Size",
          image: "",
          isAutoAddedOfferGift: true,
          isOfferBenefit: true,
          isFree: true,
          offerId: "o1",
        },
      ],
    });
  const AUTO_KEY = "offer-gift:o1:half-zipped-sweater";

  it("preserves the unchanged original auto-gift color even at stock zero", async () => {
    mocks.get.mockResolvedValue({ data: orderWithAutoGift("baby blue"), version: "v1" });
    const res = await call({
      baseVersion: "v1",
      lines: [lineP1(2)],
      offerGiftSelections: {
        [AUTO_KEY]: { productId: "p1", productHandle: "half-zipped-sweater", selectedColor: "baby blue", selectedSize: "One Size" },
      },
    });
    expect(res.status).toBe(200);
    expect(mocks.createServerCheckoutQuote).toHaveBeenCalled();
  });

  it("rejects a staff-changed auto-gift color that is sold out (409)", async () => {
    mocks.get.mockResolvedValue({ data: orderWithAutoGift("burgundy"), version: "v1" });
    const res = await call({
      baseVersion: "v1",
      lines: [lineP1(2)],
      offerGiftSelections: {
        [AUTO_KEY]: { productId: "p1", productHandle: "half-zipped-sweater", selectedColor: "baby blue", selectedSize: "One Size" },
      },
    });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("variant_not_purchasable");
    expect(mocks.createServerCheckoutQuote).not.toHaveBeenCalled();
  });

  it("rejects a brand-new auto-gift selection that is sold out, accepts an available one", async () => {
    const soldOut = await call({
      baseVersion: "v1",
      lines: [lineP1(2)],
      offerGiftSelections: {
        "offer-gift:o9:half-zipped-sweater": { productId: "p1", productHandle: "half-zipped-sweater", selectedColor: "baby blue", selectedSize: "One Size" },
      },
    });
    expect(soldOut.status).toBe(409);
    expect((await soldOut.json()).error).toBe("variant_not_purchasable");

    const available = await call({
      baseVersion: "v1",
      lines: [lineP1(2)],
      offerGiftSelections: {
        "offer-gift:o9:half-zipped-sweater": { productId: "p1", productHandle: "half-zipped-sweater", selectedColor: "burgundy", selectedSize: "One Size" },
      },
    });
    expect(available.status).toBe(200);
  });

  it("fails loudly when a staff-changed gift selection has no product identity (no silent skip)", async () => {
    const res = await call({
      baseVersion: "v1",
      lines: [lineP1(2)],
      offerGiftSelections: {
        "offer-gift:o9:x": { selectedColor: "burgundy", selectedSize: "One Size" },
      },
    });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("gift_product_not_found");
  });

  const orderWithChoiceGift = (color = "baby blue", productId = "p1") =>
    baseOrder({
      lineItems: [
        ...baseOrder().lineItems,
        {
          productId,
          productHandle: "half-zipped-sweater",
          productTitle: "سويتر نصف سوستة",
          price: 0,
          quantity: 1,
          selectedColor: color,
          selectedSize: "One Size",
          image: "",
          isCustomerChoiceGiftSelection: true,
          isFree: true,
          giftSelectionId: "sel1",
          offerId: "offer-choice-1",
        },
      ],
    });

  it("preserves the unchanged original choice-gift even at stock zero", async () => {
    mocks.get.mockResolvedValue({ data: orderWithChoiceGift("baby blue"), version: "v1" });
    const res = await call({
      baseVersion: "v1",
      lines: [lineP1(2)],
      customerChoiceGiftSelections: [
        { selectionId: "sel1", id: "p1", selectedColor: "baby blue", selectedSize: "One Size" },
      ],
    });
    expect(res.status).toBe(200);
  });

  it("rejects a staff-changed choice-gift that is sold out", async () => {
    mocks.get.mockResolvedValue({ data: orderWithChoiceGift("burgundy"), version: "v1" });
    const res = await call({
      baseVersion: "v1",
      lines: [lineP1(2)],
      customerChoiceGiftSelections: [
        { selectionId: "sel1", id: "p1", selectedColor: "baby blue", selectedSize: "One Size" },
      ],
    });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("variant_not_purchasable");
  });

  it("fails loudly (not silently) when the original choice-gift variant was deleted", async () => {
    // اللون الأصلي "violet" لم يعد موجودًا كمتغيّر في المنتج — لازم خطأ واضح
    // بدل ما محرك الأسعار يسقط الهدية بصمت ويتحفظ الطلب من غيرها.
    mocks.get.mockResolvedValue({ data: orderWithChoiceGift("violet"), version: "v1" });
    const res = await call({
      baseVersion: "v1",
      lines: [lineP1(2)],
      customerChoiceGiftSelections: [
        { selectionId: "sel1", id: "p1", selectedColor: "violet", selectedSize: "One Size" },
      ],
    });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("gift_variant_not_found");
    expect(mocks.createServerCheckoutQuote).not.toHaveBeenCalled();
  });
});

describe("customer details in the edit route", () => {
  beforeEach(resetRouteMocks);

  it("writes the customer fields that changed and leaves the lines and total alone", async () => {
    const res = await call({
      baseVersion: "v1",
      lines: [lineP1(2)],
      customer: { name: "مريم أحمد علي", phone: "01098765432" },
    });
    expect(res.status).toBe(200);
    const write = mocks.commit.mock.calls[0][0][0];
    expect(write.data["Billing Name"]).toBe("مريم أحمد علي");
    expect(write.data.Phone).toBe("01098765432");
    expect(write.data["Shipping Phone"]).toBe("01098765432");
    expect(write.data.customerUpdatedBy).toBe("staff-1");
    expect(typeof write.data.customerUpdatedAt).toBe("string");
    expect(write.data.lineItems).toHaveLength(1);
    expect(write.data.lineItems[0]).toMatchObject({ productHandle: "half-zipped-sweater", quantity: 2 });
    expect(write.data.Total).toBe(1650);
    expect(write.data.editHistory[0].customerChanges.map((c) => c.field)).toEqual([
      "Billing Name",
      "Phone",
    ]);
  });

  it("rejects an invalid phone before quoting or writing", async () => {
    const res = await call({
      baseVersion: "v1",
      lines: [lineP1(2)],
      customer: { phone: "0101234" },
    });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("invalid_customer_phone");
    expect(mocks.createServerCheckoutQuote).not.toHaveBeenCalled();
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("re-quotes with the new governorate and writes the new shipping", async () => {
    mocks.createServerCheckoutQuote.mockImplementation(async (input) =>
      quoteFromCart(input.cartItems, input.governorate === "الجيزة" ? { shipping: 90 } : {}),
    );
    const res = await call({
      baseVersion: "v1",
      lines: [lineP1(2)],
      customer: { province: "الجيزة" },
    });
    expect(res.status).toBe(200);
    const quoteInput = mocks.createServerCheckoutQuote.mock.calls[0][0];
    expect(quoteInput.governorate).toBe("الجيزة");
    const write = mocks.commit.mock.calls[0][0][0];
    expect(write.data["Shipping Province"]).toBe("الجيزة");
    expect(write.data.Shipping).toBe(90);
    expect(write.data.Total).toBe(1680);
    expect(write.data.editHistory[0].customerChanges[0]).toMatchObject({
      field: "Shipping Province",
      from: "القاهرة",
      to: "الجيزة",
    });
  });

  it("returns the customer in the preview without writing", async () => {
    const res = await call({
      baseVersion: "v1",
      preview: true,
      lines: [lineP1(2)],
      customer: { city: "المعادي الجديدة" },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.preview.customer.city).toBe("المعادي الجديدة");
    expect(body.preview.customerChanges).toHaveLength(1);
    expect(body.preview.customerChanges[0].label).toBe("المدينة / المنطقة");
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("leaves the customer untouched when the field is not sent", async () => {
    const res = await call({ baseVersion: "v1", lines: [lineP1(2)] });
    expect(res.status).toBe(200);
    const write = mocks.commit.mock.calls[0][0][0];
    expect(write.data.Phone).toBeUndefined();
    expect(write.data["Billing Name"]).toBeUndefined();
    expect(write.data.customerUpdatedAt).toBeUndefined();
    expect(write.data.editHistory[0].customerChanges).toBeUndefined();
  });
});
