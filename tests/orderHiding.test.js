// إخفاء الطلب: الفرض على السيرفر في كل مسار بيرجّع طلبات، والتفاعل مع restrict
// والربط، والملكية في الكتابة. كل الاختبارات على دوال السيرفر نفسها.
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  store: null, session: vi.fn(), sameOrigin: vi.fn(() => true),
  link: () => ({ linked: false, phone: null, status: "unlinked" }),
}));

vi.mock("@/lib/apiGuards", () => ({ isSameOrigin: h.sameOrigin, enforceRateLimit: () => null }));
vi.mock("@/lib/googleProfile", async () => {
  const actual = await vi.importActual("@/lib/googleProfile");
  return { readAccountSession: h.session, listGoogleOrders: actual.listGoogleOrders };
});
vi.mock("@/lib/accountLink", () => ({ readAccountLink: async () => h.link() }));
vi.mock("@/lib/serverOrderStore", () => ({
  serverOrderStore: {
    get: (...a) => h.store.get(...a), getData: (...a) => h.store.getData(...a),
    query: (...a) => h.store.query(...a), commit: (...a) => h.store.commit(...a),
  },
  OrderStoreError: class OrderStoreError extends Error {
    constructor(code, status) { super(code); this.code = code; this.status = status; }
  },
}));

import { POST } from "@/app/api/account/orders/hide/route";
import { POST as trackOrder } from "@/app/api/track-order/route";
import {
  listAccountOrders, listAllAccountOrders, listHiddenOrders, maskedDisplayId, subOrderDocs, subOrderRows,
} from "@/lib/accountOrders";
import { listGoogleOrders } from "@/lib/googleProfile";
import { isCustomerHiddenOrder, orderOwnedBy } from "@/lib/orderHiding";

const PHONE = "01012345678";
const OTHER_PHONE = "01098765432";
const SUB = "1234567890";
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days) => new Date(Date.now() - days * DAY).toISOString();
const ACCOUNT_DATE = daysAgo(30);
const key = (c, id) => `${c}/${id}`;

let docs, versions, commits, serial;
const store = () => ({
  get: async (c, id) => (docs.has(key(c, id)) ? { id, data: structuredClone(docs.get(key(c, id))), version: versions.get(key(c, id)) } : null),
  getData: async (c, id) => (docs.has(key(c, id)) ? structuredClone(docs.get(key(c, id))) : null),
  query: async (collection, options = {}) => {
    const filter = options.filters?.[0];
    return [...docs.entries()]
      .filter(([k]) => k.startsWith(`${collection}/`))
      .map(([k, data]) => ({ id: k.slice(collection.length + 1), data: structuredClone(data), version: versions.get(k) }))
      .filter((row) => !filter || String(row.data[filter.field] ?? "") === String(filter.value))
      .slice(options.offset || 0)
      .slice(0, options.limit || 50);
  },
  commit: async (writes) => {
    commits.push(writes);
    for (const w of writes) {
      const k = key(w.collection, w.id);
      if (w.version && versions.get(k) !== w.version) throw Object.assign(new Error("conflict"), { code: "ORDER_WRITE_CONFLICT" });
    }
    for (const w of writes) {
      const k = key(w.collection, w.id);
      docs.set(k, w.merge && docs.has(k) ? { ...docs.get(k), ...structuredClone(w.data) } : structuredClone(w.data));
      versions.set(k, `v${++serial}`);
    }
  },
});

const order = (id, fields = {}) => {
  docs.set(key("Orders", id), {
    Phone: PHONE, "Created at": daysAgo(2), "Financial Status": "paid", Total: 500, Currency: "EGP", ...fields,
  });
  versions.set(key("Orders", id), `v${++serial}`);
};

const request = (body) => new Request("https://windeg.com/api/account/orders/hide", {
  method: "POST",
  headers: { "content-type": "application/json", origin: "https://windeg.com" },
  body: JSON.stringify(body),
});

beforeEach(() => {
  docs = new Map();
  versions = new Map();
  commits = [];
  serial = 0;
  h.store = store();
  h.sameOrigin.mockReturnValue(true);
  h.session.mockReset().mockResolvedValue({ method: "phone", phone: PHONE });
  h.link = () => ({ linked: false, phone: null, status: "unlinked" });
  docs.set(key("Customers", PHONE), { Phone: PHONE, accountPhone: PHONE, accountCreatedAt: ACCOUNT_DATE });
});

// ── (١) الترشيح على السيرفر في كل مسار ─────────────────────────────────────
describe("الطلب المخفي ما بيظهرش في أي قائمة عميل", () => {
  beforeEach(() => {
    order("VISIBLE", { "Order Number": 1901 });
    order("HIDDEN", { "Order Number": 1902, customerHidden: true });
  });

  it("قائمة الحساب (هاتف) تستبعده بالكامل — لا كامل ولا معتّم", async () => {
    const page = await listAccountOrders({ phone: PHONE, rawPhone: PHONE, accountCreatedAt: ACCOUNT_DATE });
    expect(page.orders.map((row) => row.id)).toEqual(["VISIBLE"]);
    expect(JSON.stringify(page.orders)).not.toContain("1902");
  });

  it("listAllAccountOrders (المستخدمة في شاشة الربط) بتستبعده", async () => {
    const all = await listAllAccountOrders({ phone: PHONE, rawPhone: PHONE, accountCreatedAt: ACCOUNT_DATE });
    expect(all.orders.map((row) => row.id)).toEqual(["VISIBLE"]);
  });

  it("مسار جوجل (subOrderRows وsubOrderDocs) بيستبعده", async () => {
    order("G_HIDDEN", { accountGoogleSub: SUB, customerHidden: true });
    order("G_VISIBLE", { accountGoogleSub: SUB });
    expect((await subOrderRows(SUB, { accountDateMs: Date.parse(ACCOUNT_DATE) })).map((r) => r.id).sort())
      .toEqual(["G_VISIBLE"]);
    expect((await subOrderDocs(SUB, { accountDateMs: Date.parse(ACCOUNT_DATE) })).map((r) => r.id))
      .toEqual(["G_VISIBLE"]);
  });

  it("قائمة جوجل الخام قبل الربط بتستبعده كذلك", async () => {
    order("G_HIDDEN", { accountGoogleSub: SUB, customerHidden: true });
    order("G_VISIBLE", { accountGoogleSub: SUB });
    expect((await listGoogleOrders(SUB)).map((row) => row.id)).toEqual(["G_VISIBLE"]);
  });
});

// ── (٢) التفاعل مع restrict ────────────────────────────────────────────────
describe("restrict: تاريخ غايب أو متعارض لا يفتح بابًا لصف مخفي", () => {
  it("تاريخ الحساب غايب: الطلب الظاهر معتّم، والمخفي مش موجود خالص", async () => {
    order("OLD_VISIBLE", { "Created at": daysAgo(3) });
    order("HIDDEN", { customerHidden: true });
    const page = await listAccountOrders({ phone: PHONE, rawPhone: PHONE, accountCreatedAt: null, accountDateMs: null });
    expect(page.orders).toHaveLength(1);
    expect(page.orders[0]).toMatchObject({ masked: true, orderNumber: null, status: "" });
    expect(JSON.stringify(page.orders)).not.toContain("HIDDEN");
  });

  it("تاريخ الحساب متعارض (مستندان): نفس السلوك — المخفي مستبعد", async () => {
    docs.set(key("Customers", "other@example.com"), { accountPhone: PHONE, accountCreatedAt: daysAgo(400) });
    order("HIDDEN", { customerHidden: true });
    order("VISIBLE");
    const page = await listAccountOrders({ phone: PHONE, rawPhone: PHONE, accountCreatedAt: null, accountDateMs: null });
    // صف واحد فقط: الظاهر معتّم (بصمة، بلا رقم ولا حالة)، والمخفي مش موجود.
    expect(page.orders).toHaveLength(1);
    expect(page.orders[0]).toMatchObject({ masked: true, orderNumber: null, status: "" });
    expect(JSON.stringify(page.orders)).not.toContain("HIDDEN");
  });
});

// ── (٣) الملكية ────────────────────────────────────────────────────────────
describe("orderOwnedBy: الملكية بالرقم أو بالـsub", () => {
  it("صيغ الرقم المختلفة تُطابق، والرقم التاني لا", () => {
    const data = { Phone: "01012345678" };
    expect(orderOwnedBy(data, { phone: PHONE })).toBe(true);
    expect(orderOwnedBy(data, { phone: "+201012345678" })).toBe(true);
    expect(orderOwnedBy(data, { phone: OTHER_PHONE })).toBe(false);
    expect(orderOwnedBy(data, { phone: "" })).toBe(false);
  });

  it("الـsub يطابق بالحرف، وطلب حساب تاني لا", () => {
    expect(orderOwnedBy({ accountGoogleSub: SUB }, { googleSub: SUB })).toBe(true);
    expect(orderOwnedBy({ accountGoogleSub: SUB }, { googleSub: "9999999999" })).toBe(false);
  });
});

// ── (٤) مسار الإخفاء/الإظهار ───────────────────────────────────────────────
describe("POST /api/account/orders/hide", () => {
  it("بلا جلسة ⇒ 401 وبلا كتابة", async () => {
    h.session.mockResolvedValue(null);
    order("A");
    const res = await POST(request({ orderId: "A", hidden: true }));
    expect(res.status).toBe(401);
    expect(commits).toHaveLength(0);
  });

  it("طلب رقم تاني ⇒ 403 وبلا كتابة", async () => {
    order("A", { Phone: OTHER_PHONE });
    const res = await POST(request({ orderId: "A", hidden: true }));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("forbidden");
    expect(commits).toHaveLength(0);
  });

  it("تاريخ حساب غايب ⇒ 409 order_not_verifiable وبلا كتابة", async () => {
    docs.delete(key("Customers", PHONE));
    order("A");
    const res = await POST(request({ orderId: "A", hidden: true }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("order_not_verifiable");
    expect(commits).toHaveLength(0);
  });

  it("تاريخ حساب متعارض ⇒ 409 وبلا كتابة", async () => {
    docs.set(key("Customers", "other@example.com"), { accountPhone: PHONE, accountCreatedAt: daysAgo(400) });
    order("A");
    const res = await POST(request({ orderId: "A", hidden: true }));
    expect(res.status).toBe(409);
    expect(commits).toHaveLength(0);
  });

  it("صف معتّم (أقدم من إنشاء الحساب) ⇒ 409 وبلا كتابة", async () => {
    order("OLD", { "Created at": daysAgo(90) });
    const res = await POST(request({ orderId: "OLD", hidden: true }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("order_not_verifiable");
    expect(commits).toHaveLength(0);
  });

  it("إخفاء صالح ⇒ كتابة واحدة بشرط نسخة، والطلب يختفي من القائمة", async () => {
    order("A");
    const res = await POST(request({ orderId: "A", hidden: true }));
    expect(res.status).toBe(200);
    expect((await res.json())).toEqual({ success: true, hidden: true });
    expect(commits).toHaveLength(1);
    expect(commits[0]).toHaveLength(1);
    expect(commits[0][0]).toMatchObject({ collection: "Orders", id: "A", merge: true });
    expect(commits[0][0].version).toBeTruthy();
    expect(isCustomerHiddenOrder(docs.get(key("Orders", "A")))).toBe(true);
    const page = await listAccountOrders({ phone: PHONE, rawPhone: PHONE, accountCreatedAt: ACCOUNT_DATE });
    expect(page.orders).toHaveLength(0);
  });

  it("الإظهار بالبصمة: بيرجّع الصف للقائمة", async () => {
    order("A");
    await POST(request({ orderId: "A", hidden: true }));
    const [entry] = await listHiddenOrders({ phone: PHONE, rawPhone: PHONE });
    expect(entry.ref).toBe(await maskedDisplayId("A"));
    const res = await POST(request({ hiddenRef: entry.ref, hidden: false }));
    expect(res.status).toBe(200);
    expect(isCustomerHiddenOrder(docs.get(key("Orders", "A")))).toBe(false);
    const page = await listAccountOrders({ phone: PHONE, rawPhone: PHONE, accountCreatedAt: ACCOUNT_DATE });
    expect(page.orders.map((row) => row.id)).toEqual(["A"]);
  });

  it("بصمة مش بتاعة الجلسة ⇒ 404 وبلا كتابة", async () => {
    order("OTHER", { Phone: OTHER_PHONE, customerHidden: true });
    const foreignRef = await maskedDisplayId("OTHER");
    const res = await POST(request({ hiddenRef: foreignRef, hidden: false }));
    expect(res.status).toBe(404);
    expect(commits).toHaveLength(0);
  });

  it("طلب غير موجود ⇒ 404", async () => {
    const res = await POST(request({ orderId: "NOPE", hidden: true }));
    expect(res.status).toBe(404);
    expect(commits).toHaveLength(0);
  });
});

// ── (٥) التتبع برقم الطلب: الإخفاء ما بيغيّرش أي حاجة ─────────────────────
describe("/api/track-order بعد الإخفاء: نفس النتيجة بالحرف", () => {
  const track = (body) => trackOrder(new Request("https://windeg.com/api/track-order", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://windeg.com" },
    body: JSON.stringify(body),
  }));

  beforeEach(() => {
    docs.set(key("Orders", "WIND-1901"), {
      "Order Number": 1901, Phone: PHONE, "Financial Status": "paid",
      "Created at": daysAgo(2), Total: 500, Currency: "EGP", "Fulfillment Status": "shipped",
    });
    versions.set(key("Orders", "WIND-1901"), "v1");
    docs.set(key("WindCheckoutEffects", "order_number_1901"), { orderNumber: 1901, orderId: "WIND-1901" });
  });

  it("الطلب المخفي لسه بيتحل برقم الطلب + الهاتف، والرد ما بيتغيّرش", async () => {
    const before = await track({ orderNumber: "1901", phone: PHONE });
    expect(before.status).toBe(200);
    const beforeBody = await before.json();
    expect(beforeBody.found).toBe(true);

    // إخفاء الطلب من الحساب.
    const hide = await POST(request({ orderId: "WIND-1901", hidden: true }));
    expect(hide.status).toBe(200);
    expect(isCustomerHiddenOrder(docs.get(key("Orders", "WIND-1901")))).toBe(true);
    // الإخفاء مالوش دعوة بالقائمة: الصف اختفى من الحساب.
    expect((await listAccountOrders({ phone: PHONE, rawPhone: PHONE, accountCreatedAt: ACCOUNT_DATE })).orders)
      .toHaveLength(0);

    const after = await track({ orderNumber: "1901", phone: PHONE });
    expect(after.status).toBe(200);
    expect(await after.json()).toEqual(beforeBody);
  });

  it("الإخفاء مش بديل للتحقق من الملكية: رقم غلط لسه 404", async () => {
    await POST(request({ orderId: "WIND-1901", hidden: true }));
    const wrong = await track({ orderNumber: "1901", phone: OTHER_PHONE });
    expect(wrong.status).toBe(404);
    expect((await wrong.json()).found).toBe(false);
  });
});

// ── (٦) جلسة جوجل غير مربوطة: مفيش إخفاء، ومفيش أي أثر ────────────────────
describe("جلسة Google غير مربوطة: 409 بلا كتابة ولا كشف", () => {
  const googleSession = () => h.session.mockResolvedValue({ method: "google", googleSub: SUB });

  it("١) غير مربوطة ⇒ 409 order_not_verifiable", async () => {
    googleSession();
    order("G", { accountGoogleSub: SUB });
    const res = await POST(request({ orderId: "G", hidden: true }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("order_not_verifiable");
  });

  it("٢) بعد الربط بملكية متحققة ⇒ الإخفاء يشتغل", async () => {
    googleSession();
    h.link = () => ({ linked: true, phone: PHONE, status: "linked" });
    order("G", { accountGoogleSub: SUB });
    const res = await POST(request({ orderId: "G", hidden: true }));
    expect(res.status).toBe(200);
    expect((await res.json())).toEqual({ success: true, hidden: true });
    expect(isCustomerHiddenOrder(docs.get(key("Orders", "G")))).toBe(true);
    expect(commits).toHaveLength(1);
  });

  it("جلسة غير مربوطة + طلب يحمل sub الجلسة ⇒ 409 قبل أي قراءة، والرد موحّد", async () => {
    googleSession();
    order("OWN_SUB", { accountGoogleSub: SUB });
    const before = structuredClone(docs.get(key("Orders", "OWN_SUB")));
    const res = await POST(request({ orderId: "OWN_SUB", hidden: true }));
    const body = await res.json();
    expect(res.status).toBe(409);
    expect(body).toEqual({ success: false, error: "order_not_verifiable" });
    expect(Object.keys(body).sort()).toEqual(["error", "success"]);
    expect(commits).toHaveLength(0);
    expect(docs.get(key("Orders", "OWN_SUB"))).toEqual(before);
  });

  it("نفس الجلسة غير المربوطة + طلب مش بتاعها ⇒ نفس 409 بالحرف (مفيش تسريب ملكية)", async () => {
    googleSession();
    order("FOREIGN", { accountGoogleSub: "9999999999" });
    const before = structuredClone(docs.get(key("Orders", "FOREIGN")));
    const res = await POST(request({ orderId: "FOREIGN", hidden: true }));
    const body = await res.json();
    // لو الفحص كان بعد الملكية، ده كان بيرجّع 403 — والفرق بين الردين بيكشف
    // إن الطلب بيحمل sub الجلسة ولا لا.
    expect(res.status).toBe(409);
    expect(body).toEqual({ success: false, error: "order_not_verifiable" });
    expect(Object.keys(body).sort()).toEqual(["error", "success"]);
    expect(commits).toHaveLength(0);
    expect(docs.get(key("Orders", "FOREIGN"))).toEqual(before);
  });

  it("٣) الرفض ما بيسيبش أي علم ولا سجل مؤقت على مستند الطلب", async () => {
    googleSession();
    order("G", { accountGoogleSub: SUB });
    const before = structuredClone(docs.get(key("Orders", "G")));
    await POST(request({ orderId: "G", hidden: true }));
    expect(docs.get(key("Orders", "G"))).toEqual(before);
    expect(docs.get(key("Orders", "G"))).not.toHaveProperty("customerHidden");
    expect(docs.get(key("Orders", "G"))).not.toHaveProperty("customerHiddenAt");
    expect(docs.get(key("Orders", "G"))).not.toHaveProperty("customerHiddenSource");
    expect(commits).toHaveLength(0);
  });

  it("٤) رد الرفض ما بيكشفش معرّف المستند ولا أي تفصيل زيادة", async () => {
    googleSession();
    order("WIND-1902", { accountGoogleSub: SUB, "Order Number": 1902 });
    const res = await POST(request({ orderId: "WIND-1902", hidden: true }));
    const body = await res.json();
    expect(body).toEqual({ success: false, error: "order_not_verifiable" });
    expect(Object.keys(body).sort()).toEqual(["error", "success"]);
    const text = JSON.stringify(body);
    expect(text).not.toContain("WIND-1902");
    expect(text).not.toContain("1902");
    expect(text).not.toContain(PHONE);
    expect(text).not.toContain("Phone");
  });

  it("٥) الرفض ما بيأثرش على التتبع ولا على الإخفاء بعد الربط", async () => {
    googleSession();
    docs.set(key("Orders", "WIND-1901"), {
      "Order Number": 1901, Phone: PHONE, "Financial Status": "paid",
      "Created at": daysAgo(2), Total: 500, Currency: "EGP", accountGoogleSub: SUB,
    });
    versions.set(key("Orders", "WIND-1901"), "v1");
    docs.set(key("WindCheckoutEffects", "order_number_1901"), { orderNumber: 1901, orderId: "WIND-1901" });
    const track = () => trackOrder(new Request("https://windeg.com/api/track-order", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://windeg.com" },
      body: JSON.stringify({ orderNumber: "1901", phone: PHONE }),
    }));
    const beforeTrack = await (await track()).json();

    const rejected = await POST(request({ orderId: "WIND-1901", hidden: true }));
    expect(rejected.status).toBe(409);
    // التتبع بعد الرفض زي ما هو بالحرف.
    expect(await (await track()).json()).toEqual(beforeTrack);

    // وبعد الربط: الإخفاء يشتغل.
    h.link = () => ({ linked: true, phone: PHONE, status: "linked" });
    const linked = await POST(request({ orderId: "WIND-1901", hidden: true }));
    expect(linked.status).toBe(200);
    expect(isCustomerHiddenOrder(docs.get(key("Orders", "WIND-1901")))).toBe(true);
    // والتتبع لسه زي ما هو حتى بعد الإخفاء.
    expect(await (await track()).json()).toEqual(beforeTrack);
  });
});
