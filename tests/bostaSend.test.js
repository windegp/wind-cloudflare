// Tests for the Bosta payload builder and API caller.
// No test here ever calls the real Bosta API: fetch is injected.
// A created delivery is a real shipment.
import { describe, expect, it, vi } from "vitest";
import {
  BOSTA_SEND_LOCK_MS,
  BostaError,
  bostaReferenceForOrder,
  bostaSendLockActive,
  buildBostaDeliveryPayload,
  buildBostaDeliveryUpdate,
  codForOrder,
  createBostaDelivery,
  instapayAwaitingConfirmation,
  normalizeEgyptPhone,
  sendOrderToBosta,
  splitCustomerName,
  terminateBostaDelivery,
} from "@/lib/bostaSend";

const AREA = {
  cityId: "FceDyHXwpSYYF9zGW",
  cityName: "Cairo",
  zoneId: "oTL8FAlzHa",
  zoneName: "ElMaadi",
  districtId: "u4U-TSA_cG",
  districtName: "ElMaadi",
  level: "district",
};

function makeOrder(overrides = {}) {
  return {
    Name: "WIND-12345-AB",
    "Billing Name": "مريم أحمد علي",
    Email: "Mariam@Example.com",
    Phone: "01012345678",
    "Shipping Address1": "15 شارع 9، المعادي",
    "Shipping City": "المعادي",
    "Shipping Province": "القاهرة",
    "Payment Method": "cod",
    "Financial Status": "pending",
    Total: 1250,
    lineItems: [
      { productTitle: "سويتر", price: 795, quantity: 1, selectedColor: "burgundy" },
      { productTitle: "بنطلون", price: 455, quantity: 1, selectedColor: "black" },
    ],
    ...overrides,
  };
}

describe("normalizeEgyptPhone", () => {
  it("keeps a clean Egyptian mobile", () => {
    expect(normalizeEgyptPhone("01012345678")).toBe("01012345678");
  });

  it("strips spaces, dashes and a +20 prefix", () => {
    expect(normalizeEgyptPhone("+20 101 234 5678")).toBe("01012345678");
    expect(normalizeEgyptPhone("010-1234-5678")).toBe("01012345678");
  });
});

describe("splitCustomerName", () => {
  it("splits first word from the rest", () => {
    expect(splitCustomerName("مريم أحمد علي")).toEqual({
      firstName: "مريم",
      lastName: "أحمد علي",
    });
  });

  it("uses a dash as last name for a single-word name (as Bosta itself stores)", () => {
    expect(splitCustomerName("مريم")).toEqual({ firstName: "مريم", lastName: "-" });
  });
});

describe("codForOrder", () => {
  it("collects the full total for an unpaid COD order", () => {
    expect(codForOrder(makeOrder())).toBe(1250);
  });

  it("collects zero for an already-paid order", () => {
    expect(codForOrder(makeOrder({ "Financial Status": "paid", Total: 1250 }))).toBe(0);
  });

  it("parses a string total", () => {
    expect(codForOrder(makeOrder({ Total: "1,250" }))).toBe(1250);
  });

  it("collects the full total when the staff marks an InstaPay order as not transferred", () => {
    expect(codForOrder(makeOrder({ "Payment Method": "instapay" }), "collect")).toBe(1250);
  });

  it("collects zero when the staff confirms the InstaPay transfer", () => {
    expect(codForOrder(makeOrder({ "Payment Method": "instapay" }), "prepaid")).toBe(0);
  });
});

describe("buildBostaDeliveryPayload", () => {
  it("refuses an unconfirmed InstaPay order without an explicit choice", () => {
    expect(() => buildBostaDeliveryPayload(makeOrder({ "Payment Method": "instapay" }), AREA)).toThrowError(
      /bosta_instapay_choice_required/,
    );
  });

  it("sends zero COD for an InstaPay order the staff marked as transferred", () => {
    const payload = buildBostaDeliveryPayload(makeOrder({ "Payment Method": "instapay" }), AREA, {
      instapayChoice: "prepaid",
    });
    expect(payload.cod).toBe(0);
  });

  it("sends the full total for an InstaPay order the staff marked as not transferred", () => {
    const payload = buildBostaDeliveryPayload(makeOrder({ "Payment Method": "instapay" }), AREA, {
      instapayChoice: "collect",
    });
    expect(payload.cod).toBe(1250);
  });

  it("ignores the InstaPay choice for a COD order", () => {
    const payload = buildBostaDeliveryPayload(makeOrder(), AREA, { instapayChoice: "prepaid" });
    expect(payload.cod).toBe(1250);
  });

  it("puts Shipping Address2 on the street line for the carrier (create + update agree)", () => {
    const order = makeOrder({ "Shipping Address2": "الدور الثالث، شقة ٧" });
    const createPayload = buildBostaDeliveryPayload(order, AREA);
    expect(createPayload.dropOffAddress.firstLine).toBe("15 شارع 9، المعادي - الدور الثالث، شقة ٧");
    const updatePayload = buildBostaDeliveryUpdate(order, AREA);
    expect(updatePayload.dropOffAddress.firstLine).toBe("15 شارع 9، المعادي - الدور الثالث، شقة ٧");
    expect(updatePayload.dropOffAddress.secondLine).toBe("المعادي، القاهرة");
    expect(updatePayload.receiver).toEqual(createPayload.receiver);
  });

  it("builds the documented v2 payload for a COD order", () => {
    const payload = buildBostaDeliveryPayload(makeOrder(), AREA);
    expect(payload.type).toBe(10);
    expect(payload.cod).toBe(1250);
    expect(payload.businessReference).toBe("WIND-12345-AB");
    expect(payload.dropOffAddress).toEqual({
      city: "Cairo",
      districtId: "u4U-TSA_cG",
      firstLine: "15 شارع 9، المعادي",
      zoneId: "oTL8FAlzHa",
      secondLine: "المعادي، القاهرة",
      isWorkAddress: false,
    });
    expect(payload.receiver).toEqual({
      firstName: "مريم",
      lastName: "أحمد علي",
      phone: "01012345678",
      email: "mariam@example.com",
    });
    expect(payload.specs.packageType).toBe("Small");
    expect(payload.specs.packageDetails.itemsCount).toBe(2);
    expect(payload.specs.packageDetails.description).toContain("سويتر (burgundy) x 1");
  });

  it("uses the order number as both businessReference and uniqueBusinessReference", () => {
    const payload = buildBostaDeliveryPayload(makeOrder(), AREA);
    expect(payload.businessReference).toBe("WIND-12345-AB");
    expect(payload.uniqueBusinessReference).toBe("WIND-12345-AB");
  });

  it("sends zero COD for a paid card order", () => {
    const payload = buildBostaDeliveryPayload(
      makeOrder({ "Financial Status": "paid", "Payment Method": "card" }),
      AREA,
    );
    expect(payload.cod).toBe(0);
  });

  it("refuses an area without a district id (zone-only match needs the picker)", () => {
    const zoneOnly = { ...AREA, districtId: null, level: "zone" };
    expect(() => buildBostaDeliveryPayload(makeOrder(), zoneOnly)).toThrowError(
      expect.objectContaining({ code: "bosta_zone_unmapped" }),
    );
  });

  it("refuses a missing customer name, a bad phone and a too-short address", () => {
    expect(() =>
      buildBostaDeliveryPayload(makeOrder({ "Billing Name": "" }), AREA),
    ).toThrowError(expect.objectContaining({ code: "bosta_missing_customer_name" }));
    expect(() =>
      buildBostaDeliveryPayload(makeOrder({ Phone: "123" }), AREA),
    ).toThrowError(expect.objectContaining({ code: "bosta_invalid_phone" }));
    expect(() =>
      buildBostaDeliveryPayload(makeOrder({ "Shipping Address1": "شارع" }), AREA),
    ).toThrowError(expect.objectContaining({ code: "bosta_address_too_short" }));
  });

  it("refuses COD above the Bosta 30000 cap and an order with no items", () => {
    expect(() =>
      buildBostaDeliveryPayload(makeOrder({ Total: 31000 }), AREA),
    ).toThrowError(expect.objectContaining({ code: "bosta_cod_over_limit" }));
    expect(() =>
      buildBostaDeliveryPayload(makeOrder({ lineItems: [] }), AREA),
    ).toThrowError(expect.objectContaining({ code: "bosta_no_items" }));
  });
});

describe("createBostaDelivery", () => {
  const payload = { type: 10, cod: 100 };

  function okFetch(body) {
    return vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => body,
    });
  }

  it("returns the delivery id and tracking number on success", async () => {
    const fetchImpl = okFetch({
      success: true,
      data: { _id: "del-1", trackingNumber: "64666798", message: "Done" },
    });
    const result = await createBostaDelivery(payload, { apiKey: "key", fetchImpl });
    expect(result).toEqual({ deliveryId: "del-1", trackingNumber: "64666798", message: "Done" });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://app.bosta.co/api/v2/deliveries?apiVersion=1");
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("key");
    expect(JSON.parse(init.body)).toEqual(payload);
  });

  it("maps a 401 to an auth error (never a retry of the same key)", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ success: false, message: "Invalid authorization token or API key.", errorCode: 1028 }),
    });
    await expect(createBostaDelivery(payload, { apiKey: "bad", fetchImpl })).rejects.toMatchObject({
      code: "bosta_auth_failed",
      status: 500,
    });
  });

  it("passes Bosta validation codes through (e.g. zone not found)", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ success: false, message: "Zone Not Found", errorCode: 3002 }),
    });
    await expect(createBostaDelivery(payload, { apiKey: "key", fetchImpl })).rejects.toMatchObject({
      code: "bosta_error_3002",
      status: 400,
    });
  });

  it("maps a network failure to unavailable", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error("boom"));
    await expect(createBostaDelivery(payload, { apiKey: "key", fetchImpl })).rejects.toMatchObject({
      code: "bosta_unavailable",
      status: 502,
    });
  });

  it("refuses to call without a key", async () => {
    const fetchImpl = vi.fn();
    await expect(createBostaDelivery(payload, { apiKey: "", fetchImpl })).rejects.toMatchObject({
      code: "bosta_not_configured",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("sendOrderToBosta", () => {
  it("builds the payload and returns ids plus COD", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        data: { _id: "del-9", trackingNumber: "12345678", message: "Done" },
      }),
    });
    const result = await sendOrderToBosta({
      order: makeOrder(),
      area: AREA,
      apiKey: "key",
      fetchImpl,
    });
    expect(result).toEqual({
      deliveryId: "del-9",
      trackingNumber: "12345678",
      message: "Done",
      cod: 1250,
    });
  });
});

describe("instapayAwaitingConfirmation", () => {
  it("blocks an InstaPay order until the transfer is marked paid", () => {
    expect(
      instapayAwaitingConfirmation({ "Payment Method": "instapay", "Financial Status": "pending" }),
    ).toBe(true);
    expect(
      instapayAwaitingConfirmation({ "Payment Method": "InstaPay", "Financial Status": "paid" }),
    ).toBe(false);
  });

  it("never blocks cash-on-delivery or card orders", () => {
    expect(instapayAwaitingConfirmation({ "Payment Method": "cod", "Financial Status": "pending" })).toBe(false);
    expect(instapayAwaitingConfirmation({ "Payment Method": "card", "Financial Status": "pending_payment" })).toBe(false);
    expect(instapayAwaitingConfirmation(null)).toBe(false);
  });
});

describe("bostaSendLockActive", () => {
  it("treats a fresh lock as active and an old one as abandoned", () => {
    const now = 1_700_000_000_000;
    expect(bostaSendLockActive({ bostaSendLockedAtMs: now - 1000 }, now)).toBe(true);
    expect(bostaSendLockActive({ bostaSendLockedAtMs: now - BOSTA_SEND_LOCK_MS - 1 }, now)).toBe(false);
  });

  it("is inactive when the order was never locked", () => {
    expect(bostaSendLockActive({}, 1)).toBe(false);
    expect(bostaSendLockActive(null, 1)).toBe(false);
    expect(bostaSendLockActive({ bostaSendLockedAtMs: "not-a-number" }, 1)).toBe(false);
  });
});

describe("bostaReferenceForOrder", () => {
  it("uses the bare order number on the first attempt", () => {
    expect(bostaReferenceForOrder({ Name: "WIND-12345-AB" })).toBe("WIND-12345-AB");
    expect(bostaReferenceForOrder({ Name: "WIND-12345-AB", bostaRetryCount: 0 })).toBe("WIND-12345-AB");
  });

  it("adds R2, R3 … after each unlink so Bosta never sees a duplicate reference", () => {
    expect(bostaReferenceForOrder({ Name: "WIND-12345-AB", bostaRetryCount: 1 })).toBe("WIND-12345-AB-R2");
    expect(bostaReferenceForOrder({ Name: "WIND-12345-AB", bostaRetryCount: 2 })).toBe("WIND-12345-AB-R3");
  });

  it("falls back to the document id and returns empty when there is nothing to use", () => {
    expect(bostaReferenceForOrder({ id: "doc-1" })).toBe("doc-1");
    expect(bostaReferenceForOrder({})).toBe("");
  });

  it("is what the create payload actually sends", () => {
    const payload = buildBostaDeliveryPayload(makeOrder({ bostaRetryCount: 1 }), AREA);
    expect(payload.businessReference).toBe("WIND-12345-AB-R2");
    expect(payload.uniqueBusinessReference).toBe("WIND-12345-AB-R2");
  });
});

describe("terminateBostaDelivery", () => {
  function response(status) {
    return vi.fn().mockResolvedValue({ ok: status >= 200 && status < 300, status });
  }

  it("calls Bosta's terminate endpoint with the tracking number", async () => {
    const fetchImpl = response(200);
    const result = await terminateBostaDelivery("64666798", { apiKey: "key", fetchImpl });
    expect(result).toEqual({ ok: true, outcome: "terminated" });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://app.bosta.co/api/v2/deliveries/business/64666798/terminate");
    expect(init.method).toBe("DELETE");
    expect(init.headers.Authorization).toBe("key");
  });

  it("treats 404 as already gone, not as a failure", async () => {
    const result = await terminateBostaDelivery("64666798", { apiKey: "key", fetchImpl: response(404) });
    expect(result).toEqual({ ok: true, outcome: "not_found" });
  });

  it("reports a rejected key and a server error without throwing", async () => {
    expect(await terminateBostaDelivery("1", { apiKey: "key", fetchImpl: response(401) })).toEqual({
      ok: false,
      outcome: "auth_failed",
    });
    expect(await terminateBostaDelivery("1", { apiKey: "key", fetchImpl: response(500) })).toEqual({
      ok: false,
      outcome: "failed",
      status: 500,
    });
  });

  it("reports a network failure instead of throwing", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error("offline"));
    expect(await terminateBostaDelivery("1", { apiKey: "key", fetchImpl })).toEqual({ ok: false, outcome: "failed" });
  });

  it("skips an empty tracking number", async () => {
    const fetchImpl = vi.fn();
    expect(await terminateBostaDelivery("", { apiKey: "key", fetchImpl })).toEqual({ ok: false, outcome: "skipped" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses to run without an API key", async () => {
    await expect(terminateBostaDelivery("1", { apiKey: "" })).rejects.toMatchObject({ code: "bosta_not_configured" });
  });
});
