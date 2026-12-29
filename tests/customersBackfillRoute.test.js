// تعبئة مستندات العملاء: قراءة أولًا بلا أي كتابة، والكتابة بتأكيد صريح
// وبمالك فقط، ومع idempotency وما بتمسّش مستند موجود.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ verifyAdminPermission: vi.fn() }));
vi.mock("@/lib/verifyAdminIdToken", () => ({ verifyAdminPermission: mocks.verifyAdminPermission }));

let docs;
const store = {
  get: vi.fn(async (c, id) => (docs.has(`${c}/${id}`) ? { id, data: structuredClone(docs.get(`${c}/${id}`)), version: 1 } : null)),
  query: vi.fn(async (c) => [...docs.entries()].filter(([k]) => k.startsWith(`${c}/`)).map(([k, v]) => ({ id: k.split("/")[1], data: structuredClone(v) }))),
  commit: vi.fn(async (writes) => {
    for (const w of writes) {
      const key = `${w.collection}/${w.id}`;
      if (w.create && docs.has(key)) throw new Error("exists");
      docs.set(key, w.merge && docs.has(key) ? { ...docs.get(key), ...structuredClone(w.data) } : structuredClone(w.data));
    }
    return { ok: true };
  }),
};

vi.mock("@/lib/serverOrderStore", () => ({ serverOrderStore: store }));
vi.mock("@/lib/adminWriteStore", () => ({ adminWriteStore: store }));

const { GET, POST } = await import("@/app/api/admin/customers/accounts-backfill/route");

const OWNER = { ok: true, uid: "owner-1", role: "owner", status: 200 };
const STAFF = { ok: true, uid: "staff-1", role: "admin", status: 200 };

const get = () => GET(new Request("https://windeg.com/api/admin/customers/accounts-backfill"));
const post = (body) => POST(new Request("https://windeg.com/api/admin/customers/accounts-backfill", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
}));

beforeEach(() => {
  docs = new Map();
  store.get.mockClear();
  store.query.mockClear();
  store.commit.mockClear();
  mocks.verifyAdminPermission.mockReset().mockResolvedValue(OWNER);
  docs.set("WindAccountCredentials/new@example.com", { email: "new@example.com", phone: "01099998888", createdAt: 1766800000000 });
  docs.set("WindAccountCredentials/old@example.com", { email: "old@example.com" });
  docs.set("Customers/old@example.com", { Email: "old@example.com", "Total Orders": 5, "Total Spent": 2500, status: "VIP_Customer", segments: ["vip"], last_active: "2026-12-01T00:00:00.000Z" });
});

describe("حارس المالك", () => {
  it("غير المالك بيترفض 403 من غير أي كتابة", async () => {
    mocks.verifyAdminPermission.mockResolvedValue(STAFF);
    const res = await get();
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("owner_only");
    expect(store.commit).not.toHaveBeenCalled();
  });

  it("بلا جلسة 401", async () => {
    mocks.verifyAdminPermission.mockResolvedValue({ ok: false, reason: "missing_bearer_token", status: 401 });
    expect((await get()).status).toBe(401);
  });
});

describe("المعاينة (GET)", () => {
  it("بترجّع العدد والقائمة والحقول، وما بتكتبش أي حاجة", async () => {
    const body = await (await get()).json();
    expect(body).toMatchObject({ success: true, dryRun: true, missingCount: 1, fillCount: 1 });
    expect(body.willCreate[0].key).toBe("new@example.com");
    expect(body.willCreate[0].phone).toBe("01099998888");
    expect(Object.keys(body.willCreate[0].fields)).toContain("data_source");
    expect(body.willCreate[0].fields.data_source).toBe("WIND_Web");
    expect(body.willCreate[0].fields["Total Orders"]).toBeUndefined();
    expect(store.commit).not.toHaveBeenCalled();
  });

  it("بتقول تكلفة القراءة والكتابة قبل التنفيذ", async () => {
    const body = await (await get()).json();
    // ٢ حساب + ٠ بروفايل + ١ عميل = ٣ قراءات، وكتابة واحدة في دفعة واحدة.
    expect(body.cost.reads).toBe(3);
    expect(body.cost.writes).toBe(1);
    expect(body.cost.writeBatches).toBe(1);
    expect(body.limits.maxBackfill).toBe(200);
    expect(body.limits.writeBatch).toBe(400);
  });

  it("بترفض التنفيذ لو عدد الحسابات فوق السقف", async () => {
    for (let i = 0; i < 205; i += 1) {
      docs.set(`WindAccountCredentials/bulk${i}@example.com`, { email: `bulk${i}@example.com` });
    }
    const res = await post({ confirm: "BACKFILL_CUSTOMERS" });
    expect(res.status).toBe(400);
    expect((await res.json())).toMatchObject({ error: "too_many_accounts", cap: 200 });
    expect(store.commit).not.toHaveBeenCalled();
  });

  it("آمنة تتكرر: نفس النتيجة مرتين وبلا كتابة", async () => {
    const first = await (await get()).json();
    const second = await (await get()).json();
    expect(second.missingCount).toBe(first.missingCount);
    expect(store.commit).not.toHaveBeenCalled();
  });
});

describe("التنفيذ (POST)", () => {
  it("بيرفض بدون كلمة التأكيد", async () => {
    const res = await post({});
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("confirmation_required");
    expect(store.commit).not.toHaveBeenCalled();
  });

  it("بينشئ المستند الناقص، والتشغيل التاني ما بيكررش", async () => {
    const first = await (await post({ confirm: "BACKFILL_CUSTOMERS" })).json();
    expect(first).toMatchObject({ success: true, created: 1 });
    expect(docs.get("Customers/new@example.com")).toMatchObject({ Email: "new@example.com", data_source: "WIND_Web" });

    const second = await (await post({ confirm: "BACKFILL_CUSTOMERS" })).json();
    expect(second).toMatchObject({ success: true, created: 0 });
    expect([...docs.keys()].filter((k) => k === "Customers/new@example.com")).toHaveLength(1);
  });

  it("مستند عميل موجود ما بتتغيّرش عدّاداته ولا حالته ولا شرائحه", async () => {
    const before = structuredClone(docs.get("Customers/old@example.com"));
    await post({ confirm: "BACKFILL_CUSTOMERS" });
    expect(docs.get("Customers/old@example.com")).toEqual(before);
  });
});
