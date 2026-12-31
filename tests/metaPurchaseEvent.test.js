// Tests for the server-side Meta Purchase sent for manual (chat) orders.
import { describe, expect, it, vi } from "vitest";
import {
  MANUAL_ORDER_META_ACTION_SOURCE,
  META_PIXEL_ID,
  buildManualOrderPurchasePayload,
  sendManualOrderPurchase,
} from "@/lib/metaPurchaseEvent";
import { META_GRAPH_API_VERSION } from "@/lib/metaGraphApi";

const ORDER = {
  orderId: "WIND-550e8400-e29b-41d4-a716-446655440000",
  customer: {
    email: "Customer@Example.com",
    phone: "01012345678",
    firstName: "إسلام",
    lastName: "عبد الحكيم",
    city: "الدقي",
    governorate: "الجيزة",
  },
  financials: {
    total: 1250,
    currency: "EGP",
    lineItems: [
      { productId: "prod-1", qty: 2, price: 500 },
      { id: "prod-2", quantity: 1, price: 250 },
    ],
  },
};

describe("buildManualOrderPurchasePayload", () => {
  it("sends a chat-sourced Purchase with a deterministic event id", async () => {
    const payload = await buildManualOrderPurchasePayload(ORDER, { now: () => 1_700_000_000_000 });
    const event = payload.data[0];
    expect(event.event_name).toBe("Purchase");
    expect(event.event_id).toBe(`Purchase-${ORDER.orderId}`);
    expect(event.action_source).toBe("chat");
    expect(event.action_source).toBe(MANUAL_ORDER_META_ACTION_SOURCE);
    expect(event.event_time).toBe(1_700_000_000);
    expect(event.user_data.fbp).toBeUndefined();
    expect(event.user_data.fbc).toBeUndefined();
  });

  it("hashes the customer identifiers and keeps no plain values", async () => {
    const payload = await buildManualOrderPurchasePayload(ORDER);
    const { user_data: user } = payload.data[0];
    for (const key of ["em", "ph", "fn", "ln", "ct", "st", "country"]) {
      expect(user[key]).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(JSON.stringify(payload)).not.toContain("Customer@Example.com");
    expect(JSON.stringify(payload)).not.toContain("01012345678");
  });

  it("carries the order value and contents", async () => {
    const payload = await buildManualOrderPurchasePayload(ORDER);
    const { custom_data: custom } = payload.data[0];
    expect(custom.value).toBe(1250);
    expect(custom.currency).toBe("EGP");
    expect(custom.order_id).toBe(ORDER.orderId);
    expect(custom.content_type).toBe("product");
    expect(custom.contents).toEqual([
      { id: "prod-1", quantity: 2, item_price: 500 },
      { id: "prod-2", quantity: 1, item_price: 250 },
    ]);
    expect(custom.content_ids).toEqual(["prod-1", "prod-2"]);
    expect(custom.num_items).toBe(3);
  });

  it("uses the same pixel as the browser relay", () => {
    expect(META_PIXEL_ID).toBe("880930164288645");
  });

  it("refuses an order without an id", async () => {
    await expect(buildManualOrderPurchasePayload({})).rejects.toThrow();
  });
});

describe("sendManualOrderPurchase", () => {
  it("skips when the token is not configured", async () => {
    const fetchImpl = vi.fn();
    const result = await sendManualOrderPurchase(ORDER, { token: "", fetchImpl });
    expect(result).toEqual({ sent: false, skipped: true, reason: "not_configured" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("posts to the Conversions API and reports acceptance", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ events_received: 1 }) });
    const result = await sendManualOrderPurchase(ORDER, { token: "t", fetchImpl });
    expect(result).toEqual({ sent: true, status: 200, eventsReceived: 1, fbtraceId: "" });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toContain(`/${META_GRAPH_API_VERSION}/${META_PIXEL_ID}/events`);
    expect(META_GRAPH_API_VERSION).toBe("v27.0");
    expect(JSON.parse(init.body).data[0].action_source).toBe("chat");
  });

  it("retries once on a 5xx and then succeeds", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({}) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ events_received: 1 }) });
    const result = await sendManualOrderPurchase(ORDER, { token: "t", fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(result.sent).toBe(true);
  });

  it("does not retry a 4xx rejection", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: false, status: 400, json: async () => ({ error: "bad" }) });
    const result = await sendManualOrderPurchase(ORDER, { token: "t", fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ sent: false, status: 400, error: "meta_rejected" });
  });

  it("never throws when Meta is unreachable", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error("offline"));
    const result = await sendManualOrderPurchase(ORDER, { token: "t", fetchImpl });
    expect(result.sent).toBe(false);
    expect(result.error).toBe("meta_unreachable");
  });
});
