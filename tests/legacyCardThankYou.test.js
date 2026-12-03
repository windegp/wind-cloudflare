import { describe, expect, it, vi } from "vitest";
import { confirmLegacyCardThankYou, waitForLegacyCardPayment } from "@/lib/legacyCardThankYou";

const receipt = {
  orderId: "WIND-73183-B5",
  quoteToken: "signed-quote",
  subtotal: 500,
  shipping: 50,
  total: 550,
  formData: { firstName: "A" },
};

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json" },
});

const pending = () => json({ status: "pending" });
const paid = () => json({ status: "paid", total: 550, currency: "EGP" });
const emailOk = () => json({ success: true });

describe("legacy thank-you confirmation", () => {
  it("unpaid: polls but never sends the email or fires Purchase", async () => {
    const fetchImpl = vi.fn(async () => pending());
    const onPaid = vi.fn();
    const result = await confirmLegacyCardThankYou({
      receipt,
      fetchImpl,
      attempts: 3,
      wait: async () => {},
      onPaid,
    });
    expect(result.status).toBe("pending");
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(fetchImpl.mock.calls.every(([url]) => url === "/api/legacy-checkout-status")).toBe(true);
    expect(onPaid).not.toHaveBeenCalled();
  });

  it("paid: exactly one status-to-email flow and one Purchase", async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(pending())
      .mockResolvedValueOnce(paid())
      .mockResolvedValueOnce(emailOk());
    const onPaid = vi.fn();
    const result = await confirmLegacyCardThankYou({
      receipt,
      fetchImpl,
      attempts: 3,
      wait: async () => {},
      onPaid,
    });
    expect(result.status).toBe("paid");
    expect(result.emailed).toBe(true);
    expect(onPaid).toHaveBeenCalledTimes(1);
    expect(onPaid).toHaveBeenCalledWith(expect.objectContaining({ total: 550 }));
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(fetchImpl.mock.calls[2][0]).toBe("/api/create-order");
  });

  it("slow webhook: keeps polling, then sends once after it turns paid", async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(pending())
      .mockResolvedValueOnce(pending())
      .mockResolvedValueOnce(pending())
      .mockResolvedValueOnce(paid())
      .mockResolvedValueOnce(emailOk());
    const onPaid = vi.fn();
    const result = await confirmLegacyCardThankYou({
      receipt,
      fetchImpl,
      attempts: 5,
      wait: async () => {},
      onPaid,
    });
    expect(result.status).toBe("paid");
    expect(onPaid).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls.filter(([url]) => url === "/api/create-order")).toHaveLength(1);
  });

  it("replay: a second page load does not fire Purchase again when the guard says it already sent", async () => {
    const fetchImpl = vi.fn(async (url) => url === "/api/legacy-checkout-status" ? paid() : emailOk());
    const onPaid = vi.fn();
    const first = await confirmLegacyCardThankYou({ receipt, fetchImpl, attempts: 1, onPaid });
    const second = await confirmLegacyCardThankYou({ receipt, fetchImpl, attempts: 1, onPaid, purchaseAlreadySent: true });
    expect(first.status).toBe("paid");
    expect(second.status).toBe("paid");
    expect(onPaid).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls.filter(([url]) => url === "/api/create-order")).toHaveLength(2);
  });

  it("invalid credential stops immediately", async () => {
    const fetchImpl = vi.fn(async () => json({ error: "INVALID_CHECKOUT_CREDENTIAL" }, 401));
    const onPaid = vi.fn();
    const result = await waitForLegacyCardPayment({ orderId: receipt.orderId, quoteToken: receipt.quoteToken, fetchImpl, attempts: 3, wait: async () => {} });
    expect(result.status).toBe("invalid");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(onPaid).not.toHaveBeenCalled();
  });
});
