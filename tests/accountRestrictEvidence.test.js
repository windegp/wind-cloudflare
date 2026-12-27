// دليل مراجعة #322 على beeb4ab: (١) مفيش بديل «أقدم طلب» في مسار الربط،
// (٢) كل فروع فشل قراءة مستندات العميل بتنتج error/ambiguous ومش missing،
// (٣) الصفحات ما بتتخطّاش ولا بتكرّر مستندًا.
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ store: null, google: vi.fn(), session: vi.fn(), sameOrigin: vi.fn(() => true) }));
vi.mock("@/lib/apiGuards", () => ({ isSameOrigin: h.sameOrigin, enforceRateLimit: () => null }));
vi.mock("@/lib/rateLimit", () => ({ getClientIP: () => "1.2.3.4" }));
vi.mock("@/lib/googleIdToken", () => ({ verifyGoogleIdToken: h.google, GOOGLE_CLIENT_ID: "x" }));
vi.mock("@/lib/googleProfile", () => ({ readAccountSession: h.session }));
vi.mock("@/lib/serverOrderStore", () => ({
  serverOrderStore: {
    get: (...a) => h.store.get(...a), query: (...a) => h.store.query(...a), commit: (...a) => h.store.commit(...a),
  },
  OrderStoreError: class OrderStoreError extends Error {
    constructor(code, status) { super(code); this.code = code; this.status = status; }
  },
}));

import { POST } from "@/app/api/account/link/route";
import { linkReview, readAccountLink, LINK_ERROR } from "@/lib/accountLink";
import { readAccountCreatedAtDetailed, resolveAccountDateMs } from "@/lib/accountOrders";

const PHONE = "01012345678";
const SUB = "1234567890";
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days) => new Date(Date.now() - days * DAY).toISOString();
const ACCOUNT_DATE = daysAgo(30);
const key = (c, id) => `${c}/${id}`;

let docs, commits, calls;

const store = () => ({
  get: async (c, id) => (docs.has(key(c, id)) ? { id, data: structuredClone(docs.get(key(c, id))), version: "v1" } : null),
  query: async (collection, options = {}) => {
    calls.push({ collection, offset: options.offset || 0, limit: options.limit });
    const filter = options.filters?.[0];
    return [...docs.entries()]
      .filter(([k]) => k.startsWith(`${collection}/`))
      .map(([k, data]) => ({ id: k.slice(collection.length + 1), data: structuredClone(data) }))
      .filter((row) => !filter || String(row.data[filter.field] ?? "") === String(filter.value))
      .slice(options.offset || 0)
      .slice(0, options.limit || 50);
  },
  commit: async () => { commits += 1; },
});

beforeEach(() => {
  docs = new Map();
  commits = 0;
  calls = [];
  h.google.mockReset().mockResolvedValue({ sub: SUB, email: "m@x.com" });
  h.session.mockReset().mockResolvedValue({ method: "phone", phone: PHONE });
  h.sameOrigin.mockReturnValue(true);
});

// ── (١) الربط لا يستبدل تاريخًا غير متحقق بأقدم طلب ─────────────────────────
describe("linkReview وتاريخ غير متحقق: مفيش بديل من الطلبات", () => {
  const ordersMustNotBeRead = () => {
    const base = store();
    return {
      ...base,
      query: async (collection, options) => {
        if (collection === "Orders") throw new Error("Orders must not be read for the account date");
        return base.query(collection, options);
      },
    };
  };

  it("تعارض مستندين ⇒ invalid_link، ومفيش قراءة طلبات ولا كتابة", async () => {
    docs.set(key("Customers", PHONE), { Phone: PHONE, accountPhone: PHONE, accountCreatedAt: ACCOUNT_DATE });
    docs.set(key("Customers", "other@example.com"), { accountPhone: PHONE, accountCreatedAt: daysAgo(400) });
    const result = await linkReview({ phone: PHONE, googleSub: SUB, store: ordersMustNotBeRead() });
    expect(result).toEqual({ ok: false, error: LINK_ERROR.INVALID });
    expect(commits).toBe(0);
  });

  it("تاريخ مفقود ⇒ invalid_link، ومفيش قراءة طلبات", async () => {
    docs.set(key("Customers", PHONE), { Phone: PHONE, accountPhone: PHONE });
    const result = await linkReview({ phone: PHONE, googleSub: SUB, store: ordersMustNotBeRead() });
    expect(result).toEqual({ ok: false, error: LINK_ERROR.INVALID });
  });

  it("resolveAccountDateMs ما بيسألش Orders أبدًا: بلا تاريخ مخزَّن ⇒ null", async () => {
    docs.set(key("Orders", "A"), { Phone: PHONE, "Created at": daysAgo(200), Total: 100 });
    const withOrdersForbidden = ordersMustNotBeRead();
    const none = await resolveAccountDateMs(PHONE, { accountCreatedAt: null, store: withOrdersForbidden });
    expect(none).toEqual({ ms: null, source: "none" });
    const stored = await resolveAccountDateMs(PHONE, { accountCreatedAt: ACCOUNT_DATE, store: withOrdersForbidden });
    expect(stored).toEqual({ ms: Date.parse(ACCOUNT_DATE), source: "stored" });
  });

  it("المسار بيرفض التعارض بـ400 invalid_link وبلا كتابة", async () => {
    h.store = store();
    docs.set(key("Customers", PHONE), { Phone: PHONE, accountPhone: PHONE, accountCreatedAt: ACCOUNT_DATE });
    docs.set(key("Customers", "other@example.com"), { accountPhone: PHONE });
    const response = await POST(new Request("https://windeg.example/api/account/link", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://windeg.example" },
      body: JSON.stringify({ credential: "c" }),
    }));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe(LINK_ERROR.INVALID);
    expect(commits).toBe(0);
  });
});

// ── (٢) تصنيف فروع الفشل ───────────────────────────────────────────────────
describe("فروع فشل قراءة مستندات العميل: كلها error أو ambiguous، ومش missing", () => {
  const custom = (overrides) => ({ ...store(), ...overrides });

  it("القراءة المباشرة بترمي (permission denied) ⇒ error", async () => {
    const read = await readAccountCreatedAtDetailed(PHONE, {
      store: custom({ get: async () => { throw Object.assign(new Error("denied"), { code: "ORDER_STORAGE_AUTH_FAILED" }); } }),
    });
    expect(read).toMatchObject({ state: "error", value: null, error: "ORDER_STORAGE_AUTH_FAILED" });
  });

  it("استعلام الفلتر بيرمي (permission denied) ⇒ error", async () => {
    const read = await readAccountCreatedAtDetailed(PHONE, {
      store: custom({ query: async () => { throw Object.assign(new Error("denied"), { code: "ORDER_STORAGE_AUTH_FAILED" }); } }),
    });
    expect(read).toMatchObject({ state: "error", value: null, error: "ORDER_STORAGE_AUTH_FAILED" });
  });

  it("صفحة تانية بترمي ⇒ error (مش تاريخ جزئي)", async () => {
    const base = store();
    const read = await readAccountCreatedAtDetailed(PHONE, {
      store: {
        ...base,
        query: async (collection, options = {}) => {
          // أي صفحة بعد الأولى: صفحة كاملة من نفس المستند، وبعدها فشل مخزن.
          if ((options.offset || 0) > 0) throw Object.assign(new Error("down"), { code: "ORDER_STORAGE_UNAVAILABLE" });
          return Array.from({ length: options.limit }, (_, i) => ({ id: `page0-${i}`, data: { accountPhone: PHONE, accountCreatedAt: ACCOUNT_DATE } }));
        },
      },
    });
    expect(read).toMatchObject({ state: "error", value: null, error: "ORDER_STORAGE_UNAVAILABLE" });
  });

  it("مخزن بيرجّع غير مصفوفة ⇒ error (مش missing)", async () => {
    const read = await readAccountCreatedAtDetailed(PHONE, { store: custom({ query: async () => undefined }) });
    expect(read).toMatchObject({ state: "error", value: null, error: "INVALID_QUERY_RESULT" });
  });

  it("قراءة غير مكتملة ⇒ ambiguous/incomplete_scan", async () => {
    const read = await readAccountCreatedAtDetailed(PHONE, {
      store: custom({
        // كل صفحة بحجم الحدّ الأقصى بالظبط ⇒ مافيش صفحة أخيرة ⇒ الاكتمال مش مضمون.
        query: async (collection, options = {}) => (collection === "Customers"
          ? Array.from({ length: options.limit }, (_, i) => ({ id: `p${i}`, data: { accountPhone: PHONE, accountCreatedAt: ACCOUNT_DATE } }))
          : []),
      }),
    });
    expect(read).toMatchObject({ state: "ambiguous", value: null, detail: "incomplete_scan" });
  });

  it("مفيش أي مستند ⇒ missing (الحالة الوحيدة اللي بتنزل missing، وهي مش فشل قراءة)", async () => {
    const read = await readAccountCreatedAtDetailed(PHONE, { store: store() });
    expect(read).toMatchObject({ state: "missing", value: null, ids: [] });
  });

  it("فشل قراءة الربط ⇒ unavailable مش unlinked", async () => {
    const link = await readAccountLink({ phone: PHONE }, {
      store: custom({ get: async () => { throw Object.assign(new Error("down"), { code: "ORDER_STORAGE_UNAVAILABLE" }); } }),
    });
    expect(link).toMatchObject({ status: "unavailable", linked: false });
    expect(link.status).not.toBe("unlinked");
  });
});

// ── (٣) الصفحات: لا تخطّي ولا تكرار ────────────────────────────────────────
// المخزن هنا بيصفح حسب حجم الصفحة اللي الكود بيطلبها، فالتست مش متعلّق برقم
// الصفحة ولا بعدد الصفحات — بيمشي على أي حجم صفحة (٢٥ أو ١٠٠٠) وأي سقف.
describe("pagination: مفيش مستند بيتخطّى أو بيتكرّر", () => {
  const TOTAL = 601; // فوق صفحتين على أي حجم صفحة، وتحت سقف ١٠٠٠ مستند
  const pagedStore = ({ conflictAt = -1 } = {}) => ({
    get: async () => null,
    query: async (collection, options = {}) => {
      if (collection !== "Customers") return [];
      calls.push({ collection, offset: options.offset || 0, limit: options.limit });
      const start = options.offset || 0;
      const size = Math.max(0, Math.min(options.limit, TOTAL - start));
      return Array.from({ length: size }, (_, i) => {
        const index = start + i;
        return {
          id: `c${String(index).padStart(4, "0")}@example.com`,
          data: { accountPhone: PHONE, accountCreatedAt: index === conflictAt ? daysAgo(500) : ACCOUNT_DATE },
        };
      });
    },
    commit: async () => { commits += 1; },
  });

  it("٦٠١ مستند متفقين ⇒ ok، والمعرّفات ٦٠١ بلا تكرار (أكتر من صفحة اتقرأت)", async () => {
    const read = await readAccountCreatedAtDetailed(PHONE, { store: pagedStore() });
    expect(read).toMatchObject({ state: "ok", value: ACCOUNT_DATE });
    expect(read.ids).toHaveLength(TOTAL);
    expect(new Set(read.ids).size).toBe(TOTAL);
    // كل الصفحات اتقرأت: العدد الكامل موجود بلا تكرار، والقراءة بدأت من الصفر.
    expect(calls.filter((call) => call.collection === "Customers")[0].offset).toBe(0);
  });

  it("التعارض في آخر مستند ⇒ ambiguous، ومفيش تخطّي", async () => {
    const read = await readAccountCreatedAtDetailed(PHONE, { store: pagedStore({ conflictAt: TOTAL - 1 }) });
    expect(read).toMatchObject({ state: "ambiguous", value: null, detail: "different_dates" });
    expect(read.ids).toHaveLength(TOTAL);
    expect(new Set(read.ids).size).toBe(TOTAL);
  });
});
