// Tests for POST /api/admin/orders/[id]/send-to-bosta.
// serverOrderStore + permission checks + the Bosta send are mocked;
// the gates, the zone resolution and the store write run for real.
// No test here calls the real Bosta API.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class BostaError extends Error {
    constructor(code, status = 502, details = {}) {
      super(code);
      this.code = code;
      this.status = status;
      this.details = details;
    }
  }
  class OrderStoreError extends Error {
    constructor(code, status = 503) {
      super(code);
      this.code = code;
      this.status = status;
    }
  }
  return {
    BostaError,
    OrderStoreError,
    verifyAdminPermission: vi.fn(),
    get: vi.fn(),
    commit: vi.fn(),
    sendOrderToBosta: vi.fn(),
    getAreaDirectory: vi.fn(),
  };
});

vi.mock("@/lib/verifyAdminIdToken", () => ({
  verifyAdminPermission: mocks.verifyAdminPermission,
}));

vi.mock("@/lib/serverOrderStore", () => ({
  OrderStoreError: mocks.OrderStoreError,
  serverOrderStore: { get: mocks.get, commit: mocks.commit },
}));

vi.mock("@/lib/bostaSend", async () => {
  const actual = await vi.importActual("@/lib/bostaSend");
  return {
    ...actual,
    BostaError: mocks.BostaError,
    sendOrderToBosta: mocks.sendOrderToBosta,
  };
});

vi.mock("@/lib/bostaAreaDirectory", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, getAreaDirectory: mocks.getAreaDirectory };
});

import { POST } from "@/app/api/admin/orders/[id]/send-to-bosta/route";

const { BostaError, OrderStoreError } = mocks;

const STAFF_AUTH = { ok: true, uid: "staff-1", role: "orders", status: 200 };

function makeOrder(overrides = {}) {
  return {
    Name: "WIND-12345-AB",
    data_source: "WIND_Web",
    "Billing Name": "مريم أحمد علي",
    Email: "mariam@example.com",
    Phone: "01012345678",
    "Shipping Address1": "15 شارع 9، المعادي",
    "Shipping City": "المعادي",
    "Shipping Province": "القاهرة",
    "Payment Method": "cod",
    "Financial Status": "pending",
    "Fulfillment Status": "prepared",
    Total: 500,
    lineItems: [{ productTitle: "سويتر", price: 500, quantity: 1 }],
    ...overrides,
  };
}

function post(id, body = {}) {
  return POST(
    new Request(`https://windeg.com/api/admin/orders/${encodeURIComponent(id)}/send-to-bosta`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: { id } },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.verifyAdminPermission.mockResolvedValue(STAFF_AUTH);
  mocks.sendOrderToBosta.mockResolvedValue({
    deliveryId: "del-1",
    trackingNumber: "12345678",
    message: "Done",
    cod: 500,
  });
  mocks.getAreaDirectory.mockResolvedValue([]);
  process.env.BOSTA_API_KEY = "test-key";
});

afterEach(() => {
  delete process.env.BOSTA_API_KEY;
});

describe("gates", () => {
  it("refuses unauthenticated and forbidden callers", async () => {
    mocks.verifyAdminPermission.mockResolvedValueOnce({
      ok: false,
      reason: "missing_bearer_token",
      status: 401,
    });
    const unauth = await post("WIND-12345-AB");
    expect(unauth.status).toBe(401);

    mocks.verifyAdminPermission.mockResolvedValueOnce({
      ok: false,
      reason: "forbidden_missing_permission",
      status: 403,
    });
    const forbidden = await post("WIND-12345-AB");
    expect(forbidden.status).toBe(403);
    expect(mocks.sendOrderToBosta).not.toHaveBeenCalled();
  });

  it("returns 404 for a missing order", async () => {
    mocks.get.mockResolvedValueOnce(null);
    const res = await post("WIND-12345-AB");
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("order_not_found");
  });

  it("refuses non-WIND orders", async () => {
    mocks.get.mockResolvedValueOnce({
      data: makeOrder({ data_source: "Shopify" }),
      version: "v1",
    });
    const res = await post("WIND-12345-AB");
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("order_not_editable_source");
  });

  it("refuses orders that are not ready to ship", async () => {
    mocks.get.mockResolvedValueOnce({
      data: makeOrder({ "Fulfillment Status": "unfulfilled" }),
      version: "v1",
    });
    const res = await post("WIND-12345-AB");
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("order_not_ready_to_ship");
  });

  it("refuses orders already with a shipper", async () => {
    for (const marker of [
      { bostaTrackingNumber: "111" },
      { magexShipmentId: "mx-1" },
    ]) {
      vi.clearAllMocks();
      mocks.verifyAdminPermission.mockResolvedValue(STAFF_AUTH);
      mocks.get.mockResolvedValueOnce({
        data: makeOrder(marker),
        version: "v1",
      });
      const res = await post("WIND-12345-AB");
      expect(res.status).toBe(403);
      expect((await res.json()).error).toBe("order_already_with_shipper");
    }
    expect(mocks.sendOrderToBosta).not.toHaveBeenCalled();
  });
});

describe("zone resolution", () => {
  it("returns 400 with the city when the address has no automatic match", async () => {
    mocks.get.mockResolvedValueOnce({
      data: makeOrder({ "Shipping City": "التجمع الخامس" }),
      version: "v1",
    });
    const res = await post("WIND-12345-AB");
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("bosta_zone_unmapped");
    expect(body.cityId).toBe("FceDyHXwpSYYF9zGW");
    expect(body.cityName).toBe("Cairo");
    expect(mocks.sendOrderToBosta).not.toHaveBeenCalled();
  });

  it("accepts a staff-picked district for an unmapped address", async () => {
    const order = makeOrder({ "Shipping City": "التجمع الخامس" });
    mocks.get.mockResolvedValueOnce({ data: order, version: "v1" });
    mocks.get.mockResolvedValueOnce({ data: order, version: "v2" });
    mocks.get.mockResolvedValueOnce({
      data: { ...order, bostaTrackingNumber: "12345678" },
      version: "v3",
    });
    const res = await post("WIND-12345-AB", {
      zoneId: "g3jl3V8FMN",
      districtId: "district-5th-1",
      zoneName: "New Cairo",
      districtName: "5th Settlement - District 1",
    });
    expect(res.status).toBe(200);
    const sentArea = mocks.sendOrderToBosta.mock.calls[0][0].area;
    expect(sentArea.districtId).toBe("district-5th-1");
    expect(sentArea.zoneId).toBe("g3jl3V8FMN");
    expect(sentArea.cityId).toBe("FceDyHXwpSYYF9zGW");
  });
});

describe("full Bosta directory lookup before asking staff", () => {
  const CAIRO = "FceDyHXwpSYYF9zGW";
  const FIFTH = { name: "التجمع الخامس", zone: "New Cairo", governorate: "القاهرة", cityId: CAIRO, zoneId: "g3jl3V8FMN", districtId: "d-5th" };

  function mockSend(order) {
    mocks.get.mockResolvedValueOnce({ data: order, version: "v1" });
    mocks.get.mockResolvedValueOnce({ data: order, version: "v2" });
    mocks.get.mockResolvedValueOnce({ data: { ...order, bostaTrackingNumber: "12345678" }, version: "v3" });
  }
  const outsideSeed = () => makeOrder({ "Shipping City": "التجمع الخامس" });

  it("sends a district that is outside the seed when the directory has exactly one match, and stores the ids", async () => {
    mocks.getAreaDirectory.mockResolvedValue([FIFTH, { ...FIFTH, name: "المعادي", districtId: "d-m" }]);
    mockSend(outsideSeed());
    const res = await post("WIND-12345-AB");
    expect(res.status).toBe(200);
    const area = mocks.sendOrderToBosta.mock.calls[0][0].area;
    expect(area).toMatchObject({ cityId: CAIRO, zoneId: "g3jl3V8FMN", districtId: "d-5th", level: "directory" });
    const write = mocks.commit.mock.calls[1][0][0];
    expect(write.data.bostaAreaDistrictId).toBe("d-5th");
    expect(write.data.bostaAreaSource).toBe("auto");
  });

  it("stays unmapped when the same name exists twice in the governorate", async () => {
    mocks.getAreaDirectory.mockResolvedValue([FIFTH, { ...FIFTH, districtId: "d-other" }]);
    mocks.get.mockResolvedValueOnce({ data: outsideSeed(), version: "v1" });
    const res = await post("WIND-12345-AB");
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("bosta_zone_unmapped");
    expect(mocks.sendOrderToBosta).not.toHaveBeenCalled();
  });

  it("stays unmapped when nothing matches, or the match is in another governorate", async () => {
    mocks.getAreaDirectory.mockResolvedValue([{ ...FIFTH, governorate: "الجيزة" }]);
    mocks.get.mockResolvedValueOnce({ data: outsideSeed(), version: "v1" });
    const res = await post("WIND-12345-AB");
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("bosta_zone_unmapped");
    expect(mocks.sendOrderToBosta).not.toHaveBeenCalled();
  });

  it("stays unmapped, with no error, when Bosta is unavailable", async () => {
    mocks.getAreaDirectory.mockRejectedValue(new Error("bosta_unavailable"));
    mocks.get.mockResolvedValueOnce({ data: outsideSeed(), version: "v1" });
    const res = await post("WIND-12345-AB");
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("bosta_zone_unmapped");
    expect(mocks.sendOrderToBosta).not.toHaveBeenCalled();
  });

  it("a staff pick wins and the directory is not consulted", async () => {
    mocks.getAreaDirectory.mockResolvedValue([FIFTH]);
    mockSend(outsideSeed());
    const res = await post("WIND-12345-AB", { zoneId: "zz", districtId: "d-staff", zoneName: "Z", districtName: "D" });
    expect(res.status).toBe(200);
    expect(mocks.sendOrderToBosta.mock.calls[0][0].area.districtId).toBe("d-staff");
    expect(mocks.getAreaDirectory).not.toHaveBeenCalled();
  });

  it("stored ids win and the directory is not consulted", async () => {
    mocks.getAreaDirectory.mockResolvedValue([FIFTH]);
    mockSend({
      ...outsideSeed(),
      bostaAreaCityId: "0064Qb0OgcA", bostaAreaZoneId: "RV-5b2tDKm-", bostaAreaDistrictId: "ILMhxwMgTrH", bostaAreaSource: "customer",
    });
    const res = await post("WIND-12345-AB");
    expect(res.status).toBe(200);
    expect(mocks.sendOrderToBosta.mock.calls[0][0].area.districtId).toBe("ILMhxwMgTrH");
    expect(mocks.getAreaDirectory).not.toHaveBeenCalled();
  });

  it("a seed match is still used first without touching the directory", async () => {
    mockSend(makeOrder());
    const res = await post("WIND-12345-AB");
    expect(res.status).toBe(200);
    expect(mocks.getAreaDirectory).not.toHaveBeenCalled();
  });
});

describe("explicit city choice", () => {
  const pick = {
    cityId: "0064Qb0OgcA",
    zoneId: "RV-5b2tDKm-",
    districtId: "ILMhxwMgTrH",
    zoneName: "Dokki",
    districtName: "Dokki",
  };

  function mockSend(order) {
    mocks.get.mockResolvedValueOnce({ data: order, version: "v1" });
    mocks.get.mockResolvedValueOnce({ data: order, version: "v2" });
    mocks.get.mockResolvedValueOnce({ data: { ...order, bostaTrackingNumber: "12345678" }, version: "v3" });
  }

  it("sends to a city other than the province's city when staff picks one", async () => {
    mockSend(makeOrder({ "Shipping City": "الدقي" , "Shipping Province": "القاهرة" }));
    const res = await post("WIND-12345-AB", pick);
    expect(res.status).toBe(200);
    const sentArea = mocks.sendOrderToBosta.mock.calls[0][0].area;
    expect(sentArea.cityId).toBe("0064Qb0OgcA");
    expect(sentArea.cityName).toBe("Giza");
    expect(sentArea.districtId).toBe("ILMhxwMgTrH");
    expect(sentArea.level).toBe("manual");
  });

  it("accepts the North Coast, which has no governorate of its own", async () => {
    mockSend(makeOrder({ "Shipping Province": "مطروح", "Shipping City": "مارينا" }));
    const res = await post("WIND-12345-AB", { ...pick, cityId: "2hGtNLfRgqGrJjnW9" });
    expect(res.status).toBe(200);
    expect(mocks.sendOrderToBosta.mock.calls[0][0].area.cityName).toBe("North Coast");
  });

  it("works when the province is unknown but the staff picked a city", async () => {
    mockSend(makeOrder({ "Shipping Province": "غير معروفة" }));
    const res = await post("WIND-12345-AB", pick);
    expect(res.status).toBe(200);
    expect(mocks.sendOrderToBosta.mock.calls[0][0].area.cityId).toBe("0064Qb0OgcA");
  });

  it("still refuses an unknown province with no city choice", async () => {
    mocks.get.mockResolvedValueOnce({ data: makeOrder({ "Shipping Province": "غير معروفة" }), version: "v1" });
    const res = await post("WIND-12345-AB");
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("bosta_zone_unmapped");
  });

  it("rejects a city id Bosta does not have, before calling Bosta", async () => {
    mocks.get.mockResolvedValueOnce({ data: makeOrder(), version: "v1" });
    const res = await post("WIND-12345-AB", { ...pick, cityId: "made-up-city" });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("invalid_bosta_payload");
    expect(mocks.sendOrderToBosta).not.toHaveBeenCalled();
  });

  it("does not borrow the auto-resolved names for a different city", async () => {
    mockSend(makeOrder({ "Shipping City": "المعادي", "Shipping Province": "القاهرة" }));
    await post("WIND-12345-AB", { cityId: "0064Qb0OgcA", zoneId: "zz", districtId: "dd" });
    const sentArea = mocks.sendOrderToBosta.mock.calls[0][0].area;
    expect(sentArea.cityName).toBe("Giza");
    expect(sentArea.districtName).toBeNull();
  });
});

describe("area ids stored on the order", () => {
  const storedIds = {
    bostaAreaCityId: "0064Qb0OgcA",
    bostaAreaCityName: "Giza",
    bostaAreaZoneId: "RV-5b2tDKm-",
    bostaAreaZoneName: "Dokki",
    bostaAreaDistrictId: "ILMhxwMgTrH",
    bostaAreaDistrictName: "Dokki",
    bostaAreaSource: "customer",
  };

  function mockSend(order) {
    mocks.get.mockResolvedValueOnce({ data: order, version: "v1" });
    mocks.get.mockResolvedValueOnce({ data: order, version: "v2" });
    mocks.get.mockResolvedValueOnce({ data: { ...order, bostaTrackingNumber: "12345678" }, version: "v3" });
  }

  it("sends with the stored ids instead of guessing from the free text", async () => {
    mockSend(makeOrder({ "Shipping City": "حاجة مش معروفة", ...storedIds }));
    const res = await post("WIND-12345-AB");
    expect(res.status).toBe(200);
    const area = mocks.sendOrderToBosta.mock.calls[0][0].area;
    expect(area.cityId).toBe("0064Qb0OgcA");
    expect(area.districtId).toBe("ILMhxwMgTrH");
    expect(area.level).toBe("stored");
    const write = mocks.commit.mock.calls[1][0][0];
    expect(write.data.bostaAreaSource).toBe("customer");
    expect(write.data.bostaAreaDistrictId).toBe("ILMhxwMgTrH");
  });

  it("lets a staff pick win over the stored ids and records it as admin", async () => {
    mockSend(makeOrder(storedIds));
    const res = await post("WIND-12345-AB", {
      cityId: "FceDyHXwpSYYF9zGW",
      zoneId: "g3jl3V8FMN",
      districtId: "M7I3JaKpde",
      zoneName: "New Cairo",
      districtName: "1st Settlement",
    });
    expect(res.status).toBe(200);
    expect(mocks.sendOrderToBosta.mock.calls[0][0].area.districtId).toBe("M7I3JaKpde");
    const write = mocks.commit.mock.calls[1][0][0];
    expect(write.data.bostaAreaSource).toBe("admin");
    expect(write.data.bostaAreaCityId).toBe("FceDyHXwpSYYF9zGW");
  });

  it("ignores stored ids with an unknown city or a malformed id and falls back to matching", async () => {
    mocks.get.mockResolvedValueOnce({
      data: makeOrder({ "Shipping City": "التجمع الخامس", ...storedIds, bostaAreaCityId: "made-up" }),
      version: "v1",
    });
    const res = await post("WIND-12345-AB");
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("bosta_zone_unmapped");
    expect(mocks.sendOrderToBosta).not.toHaveBeenCalled();
  });

  it("works for an unknown province when the ids are stored", async () => {
    mockSend(makeOrder({ "Shipping Province": "غير معروفة", ...storedIds }));
    const res = await post("WIND-12345-AB");
    expect(res.status).toBe(200);
    expect(mocks.sendOrderToBosta.mock.calls[0][0].area.cityName).toBe("Giza");
  });
});

describe("send and store", () => {
  it("sends with the auto-resolved district, stores tracking and flips to shipped", async () => {
    const order = makeOrder();
    mocks.get.mockResolvedValueOnce({ data: order, version: "v1" });
    mocks.get.mockResolvedValueOnce({ data: order, version: "v2" });
    mocks.get.mockResolvedValueOnce({
      data: { ...order, bostaTrackingNumber: "12345678" },
      version: "v3",
    });
    const res = await post("WIND-12345-AB");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.trackingNumber).toBe("12345678");
    expect(body.deliveryId).toBe("del-1");

    expect(mocks.sendOrderToBosta).toHaveBeenCalledTimes(1);
    const call = mocks.sendOrderToBosta.mock.calls[0][0];
    expect(call.apiKey).toBe("test-key");
    expect(call.area.districtId).toBe("u4U-TSA_cG");
    expect(call.area.level).toBe("district");

    // كتابتان: قفل الإرسال أولًا (بنسخة الطلب)، ثم رقم التتبع (بنسخة القفل).
    expect(mocks.commit).toHaveBeenCalledTimes(2);
    const lockWrite = mocks.commit.mock.calls[0][0][0];
    expect(lockWrite.version).toBe("v1");
    expect(Number.isFinite(lockWrite.data.bostaSendLockedAtMs)).toBe(true);

    const write = mocks.commit.mock.calls[1][0][0];
    expect(write.collection).toBe("Orders");
    expect(write.version).toBe("v2");
    expect(write.merge).toBe(true);
    expect(write.data.bostaTrackingNumber).toBe("12345678");
    expect(write.data.bostaDeliveryId).toBe("del-1");
    expect(write.data.bostaSubmittedBy).toBe("staff-1");
    expect(write.data.bostaSendLockedAtMs).toBe(null);
    expect(write.data["Fulfillment Status"]).toBe("shipped");
    expect(write.data.bostaHistory).toHaveLength(1);
    expect(write.data.bostaHistory[0].trackingNumber).toBe("12345678");
    // المنطقة المحلولة بتتحفظ على الطلب.
    expect(write.data.bostaAreaDistrictId).toBe("u4U-TSA_cG");
    expect(write.data.bostaAreaCityId).toBe("FceDyHXwpSYYF9zGW");
    expect(write.data.bostaAreaSource).toBe("auto");
  });

  it("refuses to call Bosta when the server key is missing", async () => {
    delete process.env.BOSTA_API_KEY;
    mocks.get.mockResolvedValueOnce({ data: makeOrder(), version: "v1" });
    const res = await post("WIND-12345-AB");
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("bosta_not_configured");
    expect(mocks.sendOrderToBosta).not.toHaveBeenCalled();
  });

  it("passes Bosta validation errors through without writing", async () => {
    mocks.get.mockResolvedValueOnce({ data: makeOrder(), version: "v1" });
    mocks.get.mockResolvedValueOnce({ data: makeOrder(), version: "v2" });
    mocks.sendOrderToBosta.mockRejectedValueOnce(
      new BostaError("bosta_error_3002", 400, { errorCode: 3002 }),
    );
    const res = await post("WIND-12345-AB");
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("bosta_error_3002");
    // القفل اتحرر ومفيش كتابة رقم تتبع.
    const writes = mocks.commit.mock.calls.flatMap((call) => call[0]);
    expect(writes.some((write) => write.data && write.data.bostaTrackingNumber)).toBe(false);
  });

  it("returns the tracking number on a write conflict instead of creating a second shipment", async () => {
    mocks.get.mockResolvedValueOnce({ data: makeOrder(), version: "v1" });
    mocks.get.mockResolvedValueOnce({ data: makeOrder(), version: "v2" });
    mocks.commit
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new OrderStoreError("ORDER_WRITE_CONFLICT", 409));
    const res = await post("WIND-12345-AB");
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toBe("order_write_conflict");
    expect(body.trackingNumber).toBe("12345678");
    expect(mocks.sendOrderToBosta).toHaveBeenCalledTimes(1);
  });
});

describe("instapay choice", () => {
  it("requires an explicit choice before shipping an unconfirmed InstaPay order", async () => {
    mocks.get.mockResolvedValueOnce({
      data: makeOrder({ "Payment Method": "instapay", "Financial Status": "pending" }),
      version: "v1",
    });
    const res = await post("WIND-12345-AB");
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("bosta_instapay_choice_required");
    expect(mocks.sendOrderToBosta).not.toHaveBeenCalled();
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("rejects a choice value it does not know", async () => {
    mocks.get.mockResolvedValueOnce({
      data: makeOrder({ "Payment Method": "instapay", "Financial Status": "pending" }),
      version: "v1",
    });
    const res = await post("WIND-12345-AB", { instapayChoice: "cash" });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("bosta_instapay_choice_required");
    expect(mocks.sendOrderToBosta).not.toHaveBeenCalled();
  });

  it("ships an unpaid InstaPay order as cash on delivery without touching the payment status", async () => {
    const order = makeOrder({ "Payment Method": "instapay", "Financial Status": "pending" });
    mocks.get.mockResolvedValueOnce({ data: order, version: "v1" });
    mocks.get.mockResolvedValueOnce({ data: order, version: "v2" });
    mocks.get.mockResolvedValueOnce({ data: order, version: "v3" });
    const res = await post("WIND-12345-AB", { instapayChoice: "collect" });
    expect(res.status).toBe(200);
    expect(mocks.sendOrderToBosta).toHaveBeenCalledTimes(1);
    expect(mocks.sendOrderToBosta.mock.calls[0][0].instapayChoice).toBe("collect");
    const write = mocks.commit.mock.calls[1][0][0];
    expect(write.data.bostaTrackingNumber).toBe("12345678");
    expect(write.data["Financial Status"]).toBeUndefined();
    expect(write.data.bostaHistory.at(-1).instapayChoice).toBe("collect");
  });

  it("records the order as paid when the staff confirms the transfer", async () => {
    const order = makeOrder({ "Payment Method": "instapay", "Financial Status": "pending" });
    mocks.get.mockResolvedValueOnce({ data: order, version: "v1" });
    mocks.get.mockResolvedValueOnce({ data: order, version: "v2" });
    mocks.get.mockResolvedValueOnce({ data: order, version: "v3" });
    const res = await post("WIND-12345-AB", { instapayChoice: "prepaid" });
    expect(res.status).toBe(200);
    expect(mocks.sendOrderToBosta.mock.calls[0][0].instapayChoice).toBe("prepaid");
    const write = mocks.commit.mock.calls[1][0][0];
    expect(write.data["Financial Status"]).toBe("paid");
    expect(write.data.bostaHistory.at(-1).instapayChoice).toBe("prepaid");
  });

  it("ignores the InstaPay choice for every other payment method", async () => {
    const order = makeOrder({ "Payment Method": "cod", "Financial Status": "pending" });
    mocks.get.mockResolvedValueOnce({ data: order, version: "v1" });
    mocks.get.mockResolvedValueOnce({ data: order, version: "v2" });
    mocks.get.mockResolvedValueOnce({ data: order, version: "v3" });
    const res = await post("WIND-12345-AB", { instapayChoice: "prepaid" });
    expect(res.status).toBe(200);
    expect(mocks.sendOrderToBosta.mock.calls[0][0].instapayChoice).toBeUndefined();
    const write = mocks.commit.mock.calls[1][0][0];
    expect(write.data["Financial Status"]).toBeUndefined();
  });

  it("ships an InstaPay order once the transfer is marked paid", async () => {
    const order = makeOrder({ "Payment Method": "instapay", "Financial Status": "paid" });
    mocks.get.mockResolvedValueOnce({ data: order, version: "v1" });
    mocks.get.mockResolvedValueOnce({ data: order, version: "v2" });
    mocks.get.mockResolvedValueOnce({ data: order, version: "v3" });
    const res = await post("WIND-12345-AB");
    expect(res.status).toBe(200);
    expect(mocks.sendOrderToBosta).toHaveBeenCalledTimes(1);
    const write = mocks.commit.mock.calls[1][0][0];
    expect(write.data.bostaTrackingNumber).toBe("12345678");
  });
});

describe("send lock", () => {
  it("refuses while another send holds a fresh lock", async () => {
    mocks.get.mockResolvedValueOnce({
      data: makeOrder({ bostaSendLockedAtMs: Date.now() - 60 * 1000 }),
      version: "v1",
    });
    const res = await post("WIND-12345-AB");
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("order_send_in_progress");
    expect(mocks.sendOrderToBosta).not.toHaveBeenCalled();
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("takes over a stale lock left behind by a failed attempt", async () => {
    const order = makeOrder({ bostaSendLockedAtMs: Date.now() - 11 * 60 * 1000 });
    mocks.get.mockResolvedValueOnce({ data: order, version: "v1" });
    mocks.get.mockResolvedValueOnce({ data: order, version: "v2" });
    mocks.get.mockResolvedValueOnce({ data: order, version: "v3" });
    const res = await post("WIND-12345-AB");
    expect(res.status).toBe(200);
    expect(mocks.sendOrderToBosta).toHaveBeenCalledTimes(1);
  });

  it("loses the race when two sends read the same version", async () => {
    mocks.get.mockResolvedValueOnce({ data: makeOrder(), version: "v1" });
    mocks.commit.mockRejectedValueOnce(new OrderStoreError("ORDER_WRITE_CONFLICT", 409));
    const res = await post("WIND-12345-AB");
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("order_send_in_progress");
    expect(mocks.sendOrderToBosta).not.toHaveBeenCalled();
  });
});
