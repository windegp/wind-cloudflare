// التعبئة الرجعية: dryRun لا يكتب شيئًا، والتقديرات صحيحة، والحالات
// غير القابلة للحل تُعدّ ولا تُخمَّن، والكتابة لا تحدث إلا بـdryRun:false.
import { describe, expect, it, vi, beforeEach } from "vitest";

const store = { rows: [], orders: new Map(), commits: [] };

vi.mock("@/lib/serverOrderStore", () => ({
  serverOrderStore: {
    async query(collection, options = {}) {
      if (collection === "Customers" && !options.filters) return store.rows;
      if (collection === "Customers" && options.filters) {
        const { value } = options.filters[0];
        return store.rows.filter((row) => String(row.data?.Phone || "") === String(value));
      }
      if (collection === "Orders") {
        const { value } = options.filters[0];
        return store.orders.get(String(value)) || [];
      }
      return [];
    },
    async commit(writes) {
      store.commits.push(...writes);
    },
  },
}));

const auth = { ok: true, role: "admin" };
vi.mock("@/lib/verifyAdminIdToken", () => ({ verifyAdminPermission: vi.fn(async () => auth) }));

import { POST } from "@/app/api/admin/account-backfill/route";

const PHONE = "01026628476";
const OLD = "2026-06-01 12:00:00";
const RECENT = "2026-12-21 09:00:00";

const customer = (id, data = {}) => ({ id, version: "v1", data: { Phone: PHONE, ...data } });
const order = (id, createdAt) => ({ id, data: { "Created at": createdAt, Phone: PHONE } });

const post = (body = {}) => POST(new Request("https://www.windeg.com/api/admin/account-backfill", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
}));

beforeEach(() => {
  store.rows = [];
  store.orders = new Map();
  store.commits = [];
  auth.ok = true;
});

describe("POST /api/admin/account-backfill", () => {
  it("dryRun افتراضيًا: يحسب ولا يكتب", async () => {
    store.rows = [customer("c1")];
    store.orders.set(PHONE, [order("o1", OLD), order("o2", RECENT)]);
    const response = await post({});
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.dryRun).toBe(true);
    expect(body.wouldStamp).toBe(1);
    expect(body.writes).toBe(0);
    // الطلب القديم خارج نافذة الستة أشهر فلا يظهر أصلًا؛ داخل النافذة واحد.
    expect(body.ordersUnmasked).toBe(1);
    expect(body.samples[0].accountCreatedAt).toBe(new Date(Date.parse("2026-06-01T12:00:00")).toISOString());
    expect(store.commits).toEqual([]);
  });

  it("dryRun:false يكتب مرة واحدة لكل حساب، ويحفظ تاريخ أقدم طلب", async () => {
    store.rows = [customer("c1")];
    store.orders.set(PHONE, [order("o1", OLD), order("o2", RECENT)]);
    const body = await (await post({ dryRun: false })).json();
    expect(body.writes).toBe(1);
    expect(store.commits).toHaveLength(1);
    expect(store.commits[0]).toMatchObject({ collection: "Customers", id: "c1", merge: true });
    expect(store.commits[0].data.accountCreatedAt).toBe(new Date(Date.parse("2026-06-01T12:00:00")).toISOString());
    expect(store.commits[0].data.accountPhone).toBe(PHONE);
  });

  it("الحساب الذي له تاريخ لا يُلمس", async () => {
    store.rows = [customer("c1", { accountCreatedAt: "2026-01-05T09:00:00.000Z" })];
    const body = await (await post({ dryRun: false })).json();
    expect(body.alreadySet).toBe(1);
    expect(body.wouldStamp).toBe(0);
    expect(store.commits).toEqual([]);
  });

  it("بلا طلبات أو بلا رقم أو بمستندين: يُعدّ ولا يُكتب", async () => {
    store.rows = [
      customer("no-orders", { Phone: "01111111111" }),
      { id: "no-phone", version: "v1", data: {} },
      customer("dup-1"),
      { id: "dup-2", version: "v1", data: { Phone: PHONE } },
    ];
    store.orders.set(PHONE, [order("o1", RECENT)]);
    const body = await (await post({ dryRun: false })).json();
    expect(body.wouldStamp).toBe(0);
    expect(body.writes).toBe(0);
    expect(body.unresolved).toMatchObject({ noOrders: 1, noPhone: 1, ambiguous: 2 });
    expect(store.commits).toEqual([]);
  });

  it("يفصل بين الطلبات داخل النافذة وخارجها في العدّ", async () => {
    store.rows = [customer("c1")];
    store.orders.set(PHONE, [order("old", "2025-01-01 09:00:00"), order("new", RECENT)]);
    const body = await (await post({})).json();
    expect(body.ordersUnmasked).toBe(1);
  });

  it("يرفض غير المخوّل", async () => {
    auth.ok = false;
    const response = await post({});
    expect(response.status).toBe(401);
  });

  it("يُرجع nextOffset لإكمال الدفعة", async () => {
    store.rows = [customer("c1"), customer("c2")];
    const body = await (await post({ limit: 2 })).json();
    expect(body.nextOffset).toBe(2);
  });
});
