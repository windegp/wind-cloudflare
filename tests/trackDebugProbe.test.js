// TEMPORARY: covers the diagnostic header that ships with the tracking fix probe.
import { beforeEach, describe, expect, it, vi } from "vitest";

const serverGetMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverOrderStore", () => ({
  OrderStoreError: class extends Error {},
  serverOrderStore: {
    get: (...a) => serverGetMock(...a),
    getData: async (...a) => {
      const record = await serverGetMock(...a);
      return record ? record.data : null;
    },
  },
}));
vi.mock("@/lib/apiGuards", async (orig) => ({ ...(await orig()), enforceRateLimit: vi.fn(async () => null) }));

import { POST } from "@/app/api/track-order/route";

const DEBUG = { origin: "https://windeg.com", "x-track-debug": "windeg-track-diag-7f3a91" };
const call = (body, headers = DEBUG) =>
  POST(new Request("https://windeg.com/api/track-order", { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) }));

beforeEach(() => serverGetMock.mockReset());

describe("track-order diagnostic header", () => {
  it("names the branch that returned 404 only when the header is present", async () => {
    serverGetMock.mockResolvedValue(null);
    const withHeader = await call({ orderNumber: "1852", phone: "01055351494" });
    expect(withHeader.status).toBe(404);
    const body = await withHeader.json();
    expect(body.reason).toBe("index");
    expect(body.debug.indexFound).toBe(false);

    const without = await call({ orderNumber: "1852", phone: "01055351494" }, { origin: "https://windeg.com" });
    const plain = await without.json();
    expect(plain.reason).toBeUndefined();
    expect(plain.debug).toBeUndefined();
    expect(plain.found).toBe(false);
  });

  it("shows the number the order document actually carries when the index resolved", async () => {
    serverGetMock.mockImplementation(async (collection, id) => {
      if (collection === "WindCheckoutEffects") return { data: { orderId: "WIND-26570-8H", orderNumber: 1852 } };
      return { data: { Name: id, Phone: "01055351494", "Financial Status": "pending", "Order Number": 1849 } };
    });
    const response = await call({ orderNumber: "1852", phone: "01055351494" });
    const body = await response.json();
    expect(body.reason).toBe("order");
    expect(body.debug.orderFound).toBe(true);
    expect(body.debug.orderNumber).toBe(1849);
  });
});
