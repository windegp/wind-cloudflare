// Tests for POST /api/admin/orders/[id]/edit — Shopify-style order edit.
// serverOrderStore + permission checks are mocked; the recompute, gates
// and availability checks run for real.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class OrderStoreError extends Error {
    constructor(code, status = 503) {
      super(code);
      this.code = code;
      this.status = status;
    }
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

import { POST } from "@/app/api/admin/orders/[id]/edit/route";

const { OrderStoreError } = mocks;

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

function baseOrder(overrides = {}) {
  return {
    data_source: "WIND_Web",
    "Fulfillment Status": "unfulfilled",
    "Payment Method": "cod",
    "Financial Status": "pending",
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

const lineP1 = (quantity = 2, extra = {}) => ({
  productId: "p1",
  productHandle: "half-zipped-sweater",
  selectedColor: "burgundy",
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

describe("POST /api/admin/orders/[id]/edit", () => {
  beforeEach(() => {
    mocks.verifyAdminPermission.mockReset();
    mocks.get.mockReset();
    mocks.getData.mockReset();
    mocks.query.mockReset();
    mocks.commit.mockReset();
    mocks.verifyAdminPermission.mockResolvedValue(ORDERS_AUTH);
    mocks.get.mockResolvedValue({ data: baseOrder(), version: "v1" });
    mocks.getData.mockImplementation(async (_collection, id) => PRODUCTS_BY_ID[id] || null);
    mocks.query.mockResolvedValue([]);
    mocks.commit.mockResolvedValue({});
  });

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

  it("refuses orders past unfulfilled", async () => {
    for (const status of ["prepared", "shipped", "delivered", "cancelled"]) {
      mocks.get.mockResolvedValue({
        data: baseOrder({ "Fulfillment Status": status }),
        version: "v1",
      });
      const res = await call({ baseVersion: "v1", lines: [lineP1(1)] });
      expect(res.status).toBe(403);
      expect((await res.json()).error).toBe("order_not_editable_status");
    }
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

  it("changes quantity and recomputes totals server-side", async () => {
    const res = await call({ baseVersion: "v1", lines: [lineP1(1)] });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.oldTotal).toBe(1650);
    expect(body.newTotal).toBe(855); // 795 + 60 shipping
    expect(body.settlement).toBe("cod_less");
    expect(mocks.commit).toHaveBeenCalledTimes(1);
    const write = mocks.commit.mock.calls[0][0][0];
    expect(write.collection).toBe("Orders");
    expect(write.version).toBe("v1");
    expect(write.merge).toBe(true);
    expect(write.data.Total).toBe(855);
    expect(typeof write.data.Total).toBe("number");
    expect(write.data.Subtotal).toBe(795);
    expect(write.data.lineItems).toHaveLength(1);
    expect(write.data.lineItems[0].quantity).toBe(1);
    expect(write.data.editHistory).toHaveLength(1);
    expect(write.data.editHistory[0]).toMatchObject({
      by: "staff-1",
      byRole: "orders",
      oldTotal: 1650,
      newTotal: 855,
    });
  });

  it("adds a new line at the product's current server price", async () => {
    const res = await call({
      baseVersion: "v1",
      lines: [
        lineP1(2),
        {
          productId: "p2",
          productHandle: "cloudy-melton-hoodie",
          selectedColor: "baby blue",
          selectedSize: "One Size",
          quantity: 1,
          lineDiscount: null,
        },
      ],
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.newTotal).toBe(1590 + 725 + 60);
    const write = mocks.commit.mock.calls[0][0][0];
    expect(write.data.lineItems).toHaveLength(2);
    expect(write.data.lineItems[1]).toMatchObject({
      productId: "p2",
      price: 725,
      quantity: 1,
    });
  });

  it("applies a per-line percent discount and an order-level fixed discount", async () => {
    const res = await call({
      baseVersion: "v1",
      lines: [lineP1(2, { lineDiscount: { type: "percent", value: 10 } })],
      orderDiscount: { type: "fixed", value: 50 },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    // lines: 2 × 715.5 = 1431; order discount 50; total 1431 − 50 + 60 = 1441
    expect(body.newTotal).toBe(1441);
    const write = mocks.commit.mock.calls[0][0][0];
    expect(write.data["Discount Amount"]).toBe(50);
    expect(write.data["Edit Discount"]).toMatchObject({
      type: "fixed",
      value: 50,
      amount: 50,
    });
  });

  it("carries offer-benefit lines verbatim and refuses client edits to them", async () => {
    const freeLine = {
      productId: "p1",
      productHandle: "half-zipped-sweater",
      productTitle: "سويتر نصف سوستة",
      name: "سويتر نصف سوستة - One Size",
      price: 0,
      originalPrice: 795,
      quantity: 1,
      selectedColor: "burgundy",
      selectedSize: "One Size",
      isOfferBenefit: true,
      isFree: true,
    };
    mocks.get.mockResolvedValue({
      data: baseOrder({ lineItems: [baseOrder().lineItems[0], freeLine] }),
      version: "v1",
    });
    const res = await call({ baseVersion: "v1", lines: [lineP1(1)] });
    expect(res.status).toBe(200);
    const write = mocks.commit.mock.calls[0][0][0];
    expect(write.data.lineItems).toHaveLength(2);
    expect(write.data.lineItems[1]).toEqual(freeLine);
    expect(write.data.Subtotal).toBe(795);

    const bad = await call({
      baseVersion: "v1",
      lines: [lineP1(1), { ...lineP1(1), isFree: true }],
    });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toBe("offer_benefit_lines_locked");
  });

  it("refuses deleting all lines", async () => {
    const res = await call({ baseVersion: "v1", lines: [] });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("invalid_edit_payload");
  });

  it("refuses an unknown product, an unknown variant and unavailable stock", async () => {
    const unknown = await call({
      baseVersion: "v1",
      lines: [lineP1(2), { productId: "nope", productHandle: "nope", selectedColor: "", selectedSize: "", quantity: 1, lineDiscount: null }],
    });
    expect(unknown.status).toBe(400);
    expect((await unknown.json()).error).toBe("product_not_found");

    const badVariant = await call({
      baseVersion: "v1",
      lines: [lineP1(2), { productId: "p2", productHandle: "cloudy-melton-hoodie", selectedColor: "green", selectedSize: "One Size", quantity: 1, lineDiscount: null }],
    });
    expect(badVariant.status).toBe(400);
    expect((await badVariant.json()).error).toBe("variant_not_found");

    const outOfStock = await call({
      baseVersion: "v1",
      lines: [lineP1(2), { productId: "p1", productHandle: "half-zipped-sweater", selectedColor: "baby blue", selectedSize: "One Size", quantity: 1, lineDiscount: null }],
    });
    expect(outOfStock.status).toBe(409);
    expect((await outOfStock.json()).error).toBe("variant_not_purchasable");

    const tooMany = await call({
      baseVersion: "v1",
      lines: [lineP1(2), { productId: "p2", productHandle: "cloudy-melton-hoodie", selectedColor: "baby blue", selectedSize: "One Size", quantity: 5, lineDiscount: null }],
    });
    expect(tooMany.status).toBe(409);
    expect((await tooMany.json()).error).toBe("variant_insufficient_stock");
  });

  it("locks the total of online-paid orders but allows same-total edits", async () => {
    mocks.get.mockResolvedValue({
      data: baseOrder({
        "Payment Method": "card",
        "Financial Status": "paid",
      }),
      version: "v1",
    });
    const changed = await call({ baseVersion: "v1", lines: [lineP1(1)] });
    expect(changed.status).toBe(403);
    expect((await changed.json()).error).toBe("online_order_total_locked");

    // Same total: swap burgundy for an equal-priced line is impossible here,
    // so a no-op edit (same lines) must succeed.
    const same = await call({ baseVersion: "v1", lines: [lineP1(2)] });
    expect(same.status).toBe(200);
    expect((await same.json()).newTotal).toBe(1650);
  });

  it("enforces the manual total override: cap, reason and owner/admin only", async () => {
    mocks.verifyAdminPermission.mockResolvedValue(ADMIN_AUTH);

    const overCap = await call({
      baseVersion: "v1",
      lines: [lineP1(2)],
      manualTotal: 1400,
      manualTotalReason: "خصم كبير",
    });
    expect(overCap.status).toBe(400);
    expect((await overCap.json()).error).toBe("manual_override_cap_exceeded");

    const noReason = await call({
      baseVersion: "v1",
      lines: [lineP1(2)],
      manualTotal: 1550,
      manualTotalReason: " ",
    });
    expect(noReason.status).toBe(400);
    expect((await noReason.json()).error).toBe("manual_override_reason_required");

    const increase = await call({
      baseVersion: "v1",
      lines: [lineP1(2)],
      manualTotal: 1700,
      manualTotalReason: "زيادة",
    });
    expect(increase.status).toBe(400);
    expect((await increase.json()).error).toBe("manual_override_increase_forbidden");

    mocks.verifyAdminPermission.mockResolvedValue(ORDERS_AUTH);
    const staffOverride = await call({
      baseVersion: "v1",
      lines: [lineP1(2)],
      manualTotal: 1550,
      manualTotalReason: "خصم شفوي",
    });
    expect(staffOverride.status).toBe(403);
    expect((await staffOverride.json()).error).toBe("manual_override_forbidden");

    mocks.verifyAdminPermission.mockResolvedValue(ADMIN_AUTH);
    const ok = await call({
      baseVersion: "v1",
      lines: [lineP1(2)],
      manualTotal: 1550,
      manualTotalReason: "خصم شفوي 100 جنيه",
    });
    expect(ok.status).toBe(200);
    expect((await ok.json()).newTotal).toBe(1550);
    const write = mocks.commit.mock.calls[0][0][0];
    expect(write.data["Manual Total Override"]).toMatchObject({
      amount: 100,
      reason: "خصم شفوي 100 جنيه",
      by: "admin-1",
    });
    expect(write.data.editHistory[0].manualOverride).toMatchObject({
      amount: 100,
      reason: "خصم شفوي 100 جنيه",
    });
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
});
