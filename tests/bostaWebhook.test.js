// Pure rules for the Bosta status webhook: payload normalisation, the
// state table, and when an event may move an order's fulfillment status.
import { describe, expect, it } from "vitest";
import {
  BOSTA_WEBHOOK_IPS,
  bostaStateLabel,
  canApplyFulfillment,
  eventKey,
  fulfillmentForBostaState,
  isUnlinkedShipment,
  normalizeBostaEvent,
  planBostaEvent,
  safeEqual,
  unlinkBlockedReason,
} from "@/lib/bostaWebhook";

const baseEvent = {
  trackingNumber: 48089608,
  _id: "15LmfpKYp0YILntA3jbyd",
  state: 45,
  type: "SEND",
  timeStamp: 1689252908261,
  businessReference: "WIND-12345-AB",
};

describe("normalizeBostaEvent", () => {
  it("accepts Bosta's numeric fields and normalises them to strings/numbers", () => {
    const event = normalizeBostaEvent(baseEvent);
    expect(event.trackingNumber).toBe("48089608");
    expect(event.deliveryId).toBe("15LmfpKYp0YILntA3jbyd");
    expect(event.state).toBe(45);
    expect(event.timeStamp).toBe(1689252908261);
    expect(event.businessReference).toBe("WIND-12345-AB");
    expect(event.type).toBe("SEND");
  });

  it("keeps exception details when present", () => {
    const event = normalizeBostaEvent({
      ...baseEvent,
      state: 47,
      exceptionCode: 3,
      exceptionReason: "Postponed",
      numberOfAttempts: 1,
    });
    expect(event.exceptionCode).toBe(3);
    expect(event.exceptionReason).toBe("Postponed");
    expect(event.numberOfAttempts).toBe(1);
  });

  it("rejects a payload with no shipment identifier, no state or no timestamp", () => {
    expect(normalizeBostaEvent(null)).toBeNull();
    expect(normalizeBostaEvent([])).toBeNull();
    expect(normalizeBostaEvent({ state: 45, timeStamp: 1 })).toBeNull();
    expect(normalizeBostaEvent({ trackingNumber: 1, timeStamp: 1 })).toBeNull();
    expect(normalizeBostaEvent({ trackingNumber: 1, state: 45 })).toBeNull();
    expect(normalizeBostaEvent({ trackingNumber: 1, state: "x", timeStamp: 1 })).toBeNull();
  });
});

describe("state mapping", () => {
  it("maps only delivered / returned / terminated / canceled to fulfillment", () => {
    expect(fulfillmentForBostaState(45)).toBe("delivered");
    expect(fulfillmentForBostaState(46)).toBe("returned");
    expect(fulfillmentForBostaState(48)).toBe("cancelled");
    expect(fulfillmentForBostaState(49)).toBe("cancelled");
    for (const state of [10, 20, 24, 30, 41, 47, 60, 100, 101, 105]) {
      expect(fulfillmentForBostaState(state)).toBeNull();
    }
  });

  it("labels the states an admin sees in Arabic", () => {
    expect(bostaStateLabel(45, "Delivered")).toBe("تم التسليم");
    expect(bostaStateLabel(46, "Returned to business")).toBe("مرتجع");
    expect(bostaStateLabel(48, "Terminated")).toBe("ملغي");
    expect(bostaStateLabel(30, "In transit between Hubs")).toBe("In transit between Hubs");
  });

  it("allows forward moves only, never overwriting a finished state", () => {
    expect(canApplyFulfillment("shipped", "delivered")).toBe(true);
    expect(canApplyFulfillment("prepared", "delivered")).toBe(true);
    expect(canApplyFulfillment("unfulfilled", "cancelled")).toBe(true);
    expect(canApplyFulfillment("delivered", "returned")).toBe(false);
    expect(canApplyFulfillment("delivered", "cancelled")).toBe(false);
    expect(canApplyFulfillment("cancelled", "delivered")).toBe(false);
    expect(canApplyFulfillment("returned", "delivered")).toBe(false);
    expect(canApplyFulfillment("delivered", "delivered")).toBe(false);
  });
});

describe("safeEqual", () => {
  it("compares the shared secret exactly", () => {
    expect(safeEqual("abc123", "abc123")).toBe(true);
    expect(safeEqual("abc123", "abc124")).toBe(false);
    expect(safeEqual("abc123", "abc1234")).toBe(false);
    expect(safeEqual("", "")).toBe(false);
    expect(safeEqual(undefined, "x")).toBe(false);
  });
});

describe("planBostaEvent", () => {
  const event = normalizeBostaEvent(baseEvent);

  it("delivers a shipped order and stores the state", () => {
    const plan = planBostaEvent({ "Fulfillment Status": "shipped" }, event);
    expect(plan.kind).toBe("apply");
    expect(plan.fulfillment).toBe("delivered");
    expect(plan.data["Fulfillment Status"]).toBe("delivered");
    expect(plan.data.bostaState).toBe(45);
    expect(plan.data.bostaStateLabel).toBe("تم التسليم");
    expect(plan.data.bostaStateUpdatedAt).toBe(1689252908261);
    expect(plan.data.fulfillmentUpdatedAtMs).toBe(1689252908261);
    expect(plan.data).not.toHaveProperty("Financial Status");
    expect(plan.data).not.toHaveProperty("Total");
  });

  it("is idempotent for the exact same event", () => {
    const plan = planBostaEvent({ bostaStateEventKey: eventKey(event) }, event);
    expect(plan.kind).toBe("duplicate");
    expect(plan.data).toBeNull();
  });

  it("ignores an event older than the stored one", () => {
    const plan = planBostaEvent({ bostaStateUpdatedAt: event.timeStamp + 1000 }, event);
    expect(plan.kind).toBe("stale");
  });

  it("stores a returned event on a delivered order without downgrading it", () => {
    const returned = normalizeBostaEvent({ ...baseEvent, state: 46, timeStamp: event.timeStamp + 5000 });
    const plan = planBostaEvent({ "Fulfillment Status": "delivered", bostaStateUpdatedAt: event.timeStamp }, returned);
    expect(plan.kind).toBe("apply");
    expect(plan.fulfillment).toBeNull();
    expect(plan.storedOnly).toBe(true);
    expect(plan.data.bostaState).toBe(46);
    expect(plan.data).not.toHaveProperty("Fulfillment Status");
  });

  it("respects a manual fulfillment change newer than the event", () => {
    const plan = planBostaEvent(
      { "Fulfillment Status": "shipped", fulfillmentUpdatedAtMs: event.timeStamp + 60000 },
      event,
    );
    expect(plan.fulfillment).toBeNull();
    expect(plan.data).not.toHaveProperty("Fulfillment Status");
    expect(plan.data.bostaState).toBe(45);
  });

  it("applies when the manual change is older than the event", () => {
    const plan = planBostaEvent(
      { "Fulfillment Status": "shipped", fulfillmentUpdatedAtMs: event.timeStamp - 60000 },
      event,
    );
    expect(plan.fulfillment).toBe("delivered");
  });

  it("stores an in-transit state without touching fulfillment", () => {
    const inTransit = normalizeBostaEvent({ ...baseEvent, state: 30 });
    const plan = planBostaEvent({ "Fulfillment Status": "shipped" }, inTransit);
    expect(plan.fulfillment).toBeNull();
    expect(plan.data.bostaStateName).toBe("In transit between Hubs");
    expect(plan.data).not.toHaveProperty("Fulfillment Status");
  });
});

describe("BOSTA_WEBHOOK_IPS", () => {
  it("lists Bosta's two published egress addresses", () => {
    expect(BOSTA_WEBHOOK_IPS).toEqual(["34.89.199.241", "35.246.223.19"]);
  });
});

describe("isUnlinkedShipment", () => {
  const order = {
    bostaUnlinkedTrackingNumbers: ["48089608"],
    bostaUnlinkedDeliveryIds: ["15LmfpKYp0YILntA3jbyd"],
  };

  it("ignores an event for a tracking number we unlinked", () => {
    expect(isUnlinkedShipment(order, { trackingNumber: "48089608", deliveryId: "" })).toBe(true);
  });

  it("ignores an event for a delivery id we unlinked", () => {
    expect(isUnlinkedShipment(order, { trackingNumber: "", deliveryId: "15LmfpKYp0YILntA3jbyd" })).toBe(true);
  });

  it("blocks unlinking final states and lets open ones through", () => {
    expect(unlinkBlockedReason({ bostaState: 45 })).toBe("order_already_delivered");
    expect(unlinkBlockedReason({ bostaState: 46 })).toBe("order_already_returned");
    expect(unlinkBlockedReason({ "Fulfillment Status": "delivered" })).toBe("order_already_delivered");
    expect(unlinkBlockedReason({ "Fulfillment Status": "returned" })).toBe("order_already_returned");
    expect(unlinkBlockedReason({ bostaState: 100 })).toBe("order_lost");
    expect(unlinkBlockedReason({ bostaState: 101 })).toBe("order_damaged");
    // المفتوحة والملغية بتعدي: الملغي مش نهائي بالمعنى ده.
    expect(unlinkBlockedReason({ bostaState: 20, "Fulfillment Status": "shipped" })).toBe("");
    expect(unlinkBlockedReason({ bostaState: 49, "Fulfillment Status": "cancelled" })).toBe("");
    expect(unlinkBlockedReason({})).toBe("");
    expect(unlinkBlockedReason(null)).toBe("");
  });

  it("ignores an event that arrives with only the unlinked reference", () => {
    expect(
      isUnlinkedShipment(
        { bostaUnlinkedReferences: ["WIND-12345-AB"] },
        { trackingNumber: "", deliveryId: "", businessReference: "WIND-12345-AB" },
      ),
    ).toBe(true);
    expect(
      isUnlinkedShipment(
        { bostaUnlinkedReferences: ["WIND-12345-AB"] },
        { trackingNumber: "55555555", deliveryId: "x", businessReference: "WIND-12345-AB-R2" },
      ),
    ).toBe(false);
  });

  it("does not ignore a different shipment", () => {
    expect(isUnlinkedShipment(order, { trackingNumber: "99999999", deliveryId: "other" })).toBe(false);
    expect(isUnlinkedShipment({}, { trackingNumber: "48089608" })).toBe(false);
  });

  it("plans such an event as unlinked, with no write", () => {
    const event = normalizeBostaEvent(baseEvent);
    const plan = planBostaEvent(order, event);
    expect(plan.kind).toBe("unlinked");
    expect(plan.data).toBeNull();
  });

  it("still applies an event from the replacement shipment", () => {
    const event = normalizeBostaEvent({ ...baseEvent, trackingNumber: 55555555, _id: "replacement-delivery" });
    const plan = planBostaEvent({ ...order, "Fulfillment Status": "shipped" }, event);
    expect(plan.kind).toBe("apply");
    expect(plan.fulfillment).toBe("delivered");
  });
});
