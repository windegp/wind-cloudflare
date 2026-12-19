import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/googleServiceAccount", () => ({ getGoogleAccessToken: vi.fn() }));
import { recordLegacyPromoUsage } from "@/lib/legacyPromoUsage";

let docs, store, serial;
const seed = (k, data) => docs.set(k, { data: structuredClone(data), version: String(++serial) });
const promo = { valid: true, code: "WINDABC123", usageType: "single_use" };

beforeEach(() => {
  docs = new Map(); serial = 0;
  seed("promoCodes/WINDABC123", { usedCount: 0, usedBy: [] });
  store = {
    get: vi.fn(async (c, id) => structuredClone(docs.get(`${c}/${id}`) || null)),
    commit: vi.fn(async writes => {
      for (const w of writes) {
        const d = docs.get(`${w.collection}/${w.id}`);
        if ((w.create && d) || (w.version && d?.version !== w.version)) {
          throw Object.assign(new Error("conflict"), { code: "ORDER_WRITE_CONFLICT" });
        }
      }
      for (const w of writes) {
        seed(`${w.collection}/${w.id}`,
          w.merge ? { ...docs.get(`${w.collection}/${w.id}`).data, ...w.data } : w.data);
      }
    }),
  };
});

describe("recordLegacyPromoUsage", () => {
  it("increments usedCount once per order, even on replay/race", async () => {
    const args = { orderId: "WIND-12345-AB", promo, customerId: "a@b.com" };
    expect((await recordLegacyPromoUsage(args, { store })).recorded).toBe(true);
    expect((await recordLegacyPromoUsage(args, { store })).replay).toBe(true);
    await Promise.all([
      recordLegacyPromoUsage({ ...args, orderId: "WIND-99999-ZZ" }, { store }),
      recordLegacyPromoUsage({ ...args, orderId: "WIND-99999-ZZ" }, { store }),
    ]);
    expect(docs.get("promoCodes/WINDABC123").data.usedCount).toBe(2);
  });

  it("records usedBy for once_per_customer codes", async () => {
    seed("promoCodes/WINDABC123", { usedCount: 1, usedBy: ["old@example.com"] });
    await recordLegacyPromoUsage(
      { orderId: "WIND-12345-AB", promo: { ...promo, usageType: "once_per_customer" }, customerId: "A@B.com" },
      { store });
    expect(docs.get("promoCodes/WINDABC123").data)
      .toEqual({ usedCount: 2, usedBy: ["old@example.com", "a@b.com"] });
  });

  it("no-ops without a valid promo and never touches the store", async () => {
    for (const p of [null, undefined, { valid: false, code: "X" }, { valid: true, code: "bad code!" }]) {
      expect((await recordLegacyPromoUsage({ orderId: "WIND-1", promo: p }, { store })).recorded).toBe(false);
    }
    expect(store.commit).not.toHaveBeenCalled();
  });

  it("throws when the promo document is missing (caller logs and continues)", async () => {
    docs.delete("promoCodes/WINDABC123");
    await expect(recordLegacyPromoUsage({ orderId: "WIND-12345-AB", promo }, { store }))
      .rejects.toMatchObject({ code: "PROMO_EFFECT_SOURCE_MISSING" });
  });
});
