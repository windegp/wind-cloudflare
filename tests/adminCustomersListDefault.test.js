// قائمة العملاء ما تخفيش عميل بسبب مصدره: الافتراضي «كل العملاء»، والتصفية
// بالمصدر اختيار صريح. السبب: عميل جوجل اتخفي من التاب الافتراضي لأنه
// بيكتب data_source = WIND_Google.
import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ queries: [] }));

vi.mock("@/lib/verifyAdminIdToken", () => ({ verifyAdminPermission: async () => ({ ok: true }) }));
vi.mock("@/lib/serverOrderStore", () => ({
  serverOrderStore: {
    async query(collection, options) {
      h.queries.push({ collection, options });
      return [];
    },
  },
}));

const { GET } = await import("@/app/api/admin/customers/route");

function call(url) {
  return GET({ url, headers: new Map() });
}

describe("افتراضي قائمة العملاء", () => {
  it("بلا تاب: كل العملاء بلا فلتر مصدر", async () => {
    h.queries.length = 0;
    const response = await call("https://admin.local/api/admin/customers?limit=20");
    expect(response.status).toBe(200);
    expect(h.queries[0].options.filters).toBeUndefined();
  });

  it("تاب wind: تصفية صريحة على WIND_Web فقط", async () => {
    h.queries.length = 0;
    await call("https://admin.local/api/admin/customers?tab=wind");
    expect(h.queries[0].options.filters).toEqual([{ field: "data_source", op: "EQUAL", value: "WIND_Web" }]);
  });

  it("تاب all: بلا فلتر", async () => {
    h.queries.length = 0;
    await call("https://admin.local/api/admin/customers?tab=all");
    expect(h.queries[0].options.filters).toBeUndefined();
  });

  it("الترتيب بـlast_active تنازليًا في كل الحالات", async () => {
    h.queries.length = 0;
    await call("https://admin.local/api/admin/customers");
    expect(h.queries[0].options.orderBy).toEqual({ field: "last_active", direction: "DESCENDING" });
  });
});
