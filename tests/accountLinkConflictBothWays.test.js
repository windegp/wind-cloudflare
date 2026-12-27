// تعارض الربط في الاتجاهين: حساب جوجل مربوط برقم تاني، ورقم مربوط بحساب جوجل
// تاني. في الحالتين: رفض صريح، مفيش أي كتابة، والحالة تُعرض «تعذّر التحقق» مش
// «غير مربوط».
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  store: null, sameOrigin: vi.fn(() => true), google: vi.fn(), session: vi.fn(), limited: vi.fn(() => null),
}));
vi.mock("@/lib/apiGuards", () => ({ isSameOrigin: h.sameOrigin, enforceRateLimit: () => h.limited() }));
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
import { linkAccounts, readAccountLink, LINK_ERROR } from "@/lib/accountLink";

const PHONE = "01012345678";
const OTHER_PHONE = "01098765432";
const SUB = "1234567890";
const OTHER_SUB = "0987654321";
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days) => new Date(Date.now() - days * DAY).toISOString();
const key = (c, id) => `${c}/${id}`;

let docs, commits, store;

beforeEach(() => {
  h.sameOrigin.mockReturnValue(true);
  h.google.mockReset().mockResolvedValue({ sub: SUB, email: "m@x.com" });
  h.session.mockReset().mockResolvedValue({ method: "phone", phone: PHONE });
  h.limited.mockReset().mockReturnValue(null);
  docs = new Map();
  commits = 0;
  store = {
    get: async (c, id) => (docs.has(key(c, id)) ? { id, data: structuredClone(docs.get(key(c, id))), version: "v1" } : null),
    query: async (collection, options = {}) => {
      const filter = options.filters?.[0];
      return [...docs.entries()]
        .filter(([k]) => k.startsWith(`${collection}/`))
        .map(([k, data]) => ({ id: k.slice(collection.length + 1), data: structuredClone(data) }))
        .filter((row) => !filter || String(row.data[filter.field] ?? "") === String(filter.value))
        .slice(options.offset || 0)
        .slice(0, options.limit || 50);
    },
    commit: async () => { commits += 1; },
  };
  h.store = store;
  // تاريخ حساب موجود: المراجعة تمر، فالرفض يجي من تعارض الربط نفسه لا من قراءة.
  docs.set(key("Customers", PHONE), { Phone: PHONE, accountPhone: PHONE, accountCreatedAt: daysAgo(30) });
});

const request = (body) => new Request("https://windeg.example/api/account/link", {
  method: "POST",
  headers: { "content-type": "application/json", origin: "https://windeg.example" },
  body: JSON.stringify(body),
});

describe("حساب جوجل مربوط برقم هاتف تاني", () => {
  it("linkAccounts بيرفض GOOGLE_TAKEN وبلا أي كتابة", async () => {
    docs.set(key("WindAccountGoogle", SUB), { verifiedPhone: OTHER_PHONE });
    const result = await linkAccounts({ googleSub: SUB, phone: PHONE, store });
    expect(result).toEqual({ ok: false, error: LINK_ERROR.GOOGLE_TAKEN });
    expect(commits).toBe(0);
  });

  it("المسار بيرجّع 409 وبلا كتابة", async () => {
    docs.set(key("WindAccountGoogle", SUB), { verifiedPhone: OTHER_PHONE });
    const review = await POST(request({ credential: "c" }));
    const body = await review.json();
    const confirm = await POST(request({ credential: "c", confirm: true, expected: body.review.fingerprint }));
    expect(confirm.status).toBe(409);
    expect((await confirm.json()).error).toBe(LINK_ERROR.GOOGLE_TAKEN);
    expect(commits).toBe(0);
  });

  it("الحالة تُعرض «تعذّر التحقق» مش «غير مربوط»", async () => {
    docs.set(key("WindAccountGoogle", SUB), { verifiedPhone: OTHER_PHONE });
    docs.set(key("WindAccountPhone", OTHER_PHONE), { phone: OTHER_PHONE, googleSub: "1111111111" });
    const link = await readAccountLink({ googleSub: SUB }, { store });
    expect(link).toMatchObject({ status: "unavailable", error: "link_mismatch" });
    expect(link.status).not.toBe("unlinked");
    expect(link.linked).toBe(false);
  });
});

describe("رقم هاتف مربوط بحساب جوجل تاني", () => {
  it("linkAccounts بيرفض PHONE_TAKEN وبلا أي كتابة", async () => {
    docs.set(key("WindAccountPhone", PHONE), { phone: PHONE, googleSub: OTHER_SUB });
    const result = await linkAccounts({ googleSub: SUB, phone: PHONE, store });
    expect(result).toEqual({ ok: false, error: LINK_ERROR.PHONE_TAKEN });
    expect(commits).toBe(0);
  });

  it("المسار بيرجّع 409 وبلا كتابة", async () => {
    docs.set(key("WindAccountPhone", PHONE), { phone: PHONE, googleSub: OTHER_SUB });
    const review = await POST(request({ credential: "c" }));
    const body = await review.json();
    const confirm = await POST(request({ credential: "c", confirm: true, expected: body.review.fingerprint }));
    expect(confirm.status).toBe(409);
    expect((await confirm.json()).error).toBe(LINK_ERROR.PHONE_TAKEN);
    expect(commits).toBe(0);
  });

  it("الحالة تُعرض «تعذّر التحقق» مش «غير مربوط»", async () => {
    docs.set(key("WindAccountPhone", PHONE), { phone: PHONE, googleSub: OTHER_SUB });
    docs.set(key("WindAccountGoogle", OTHER_SUB), { verifiedPhone: OTHER_PHONE });
    const link = await readAccountLink({ phone: PHONE }, { store });
    expect(link).toMatchObject({ status: "unavailable", error: "link_mismatch" });
    expect(link.status).not.toBe("unlinked");
    expect(link.linked).toBe(false);
  });
});
