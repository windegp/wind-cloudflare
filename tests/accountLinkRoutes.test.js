// الربط بطلب صريح: مفيش ربط تلقائي، والمراجعة بلا كتابة، والأرقام المعروضة
// هي اللي هتظهر فعلًا بعد الربط: نفس قواعد صفحة الطلبات (نوع الطلب، نافذة آخر
// ١٨٢ يومًا، وبعد تاريخ إنشاء الحساب)، والتأكيد بيتحقق من بصمة المراجعة.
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
import { linkReview } from "@/lib/accountLink";
import { subOrderRows, listAllAccountOrders } from "@/lib/accountOrders";

const PHONE = "01012345678";
const OLD_PHONE = "01098765432";
const SUB = "1234567890";
const DAY = 24 * 60 * 60 * 1000;
// تواريخ نسبية لا ثابتة: نافذة الستة أشهر معناها أن أي تاريخ ثابت يقدم مع الوقت
// ويقلب الاختبار. النسبي يبقى صحيحًا في أي يوم تشغيل.
const daysAgo = (days) => new Date(Date.now() - days * DAY).toISOString();
const ACCOUNT_DATE = daysAgo(10);
let docs, versions, serial, store;
const key = (c, id) => `${c}/${id}`;

beforeEach(() => {
  h.sameOrigin.mockReturnValue(true);
  h.google.mockReset();
  h.session.mockReset();
  h.limited.mockReset().mockReturnValue(null);
  docs = new Map(); versions = new Map(); serial = 0;
  store = {
    get: async (c, id) => (docs.has(key(c, id)) ? { data: structuredClone(docs.get(key(c, id))), version: versions.get(key(c, id)) } : null),
    // مخزن صغير يحترم الفلتر والترتيب والحدّ والمؤشّر، حتى تُختبر الصفحات فعلًا.
    query: async (collection, options = {}) => {
      const filter = options.filters?.[0];
      let rows = [...docs.entries()]
        .filter(([k]) => k.startsWith(`${collection}/`))
        .map(([k, data]) => ({ id: k.slice(collection.length + 1), data: structuredClone(data) }))
        .filter((row) => !filter || String(row.data[filter.field] ?? "") === String(filter.value));
      if (options.orderBy?.field) {
        const field = options.orderBy.field;
        const direction = options.orderBy.direction === "ASCENDING" ? 1 : -1;
        rows.sort((a, b) => (String(a.data[field] ?? "") < String(b.data[field] ?? "") ? -1 : 1) * direction);
      }
      if (options.startAfter?.id) {
        const index = rows.findIndex((row) => row.id === options.startAfter.id);
        if (index >= 0) rows = rows.slice(index + 1);
      }
      if (options.limit) rows = rows.slice(0, options.limit);
      return rows;
    },
    commits: 0,
    commit: async function commit(writes) {
      this.commits += 1;
      for (const w of writes) {
        const k = key(w.collection, w.id);
        if ((w.create && docs.has(k)) || (w.version && versions.get(k) !== w.version)) {
          throw Object.assign(new Error("conflict"), { code: "ORDER_WRITE_CONFLICT" });
        }
      }
      for (const w of writes) {
        const k = key(w.collection, w.id);
        docs.set(k, w.merge && docs.has(k) ? { ...docs.get(k), ...structuredClone(w.data) } : structuredClone(w.data));
        versions.set(k, String(++serial));
      }
    },
  };
  h.store = store;
  // حساب رقم عمره ١٠ أيام
  docs.set(`Customers/${PHONE}`, { Phone: PHONE, accountCreatedAt: ACCOUNT_DATE });
  versions.set(`Customers/${PHONE}`, "v1");
  h.session.mockResolvedValue({ method: "phone", phone: PHONE });
  h.google.mockResolvedValue({ sub: SUB, email: "m@x.com" });
});

const order = (id, fields) => docs.set(`Orders/${id}`, { "Created at": daysAgo(5), "Financial Status": "pending", Total: 100, ...fields });
const request = (body) => ({ json: async () => body, headers: { get: () => null }, url: "https://windeg.com/api/account/link" });
// المراجعة الأولى كما يشوفها العميل: الأرقام + البصمة اللي تُرسل مع التأكيد.
const reviewNow = async () => (await (await POST(request({ credential: "c" }))).json()).review;

describe("POST /api/account/link", () => {
  it("مراجعة بلا confirm: ترجع الأرقام وبلا أي كتابة", async () => {
    order("P1", { Phone: PHONE });
    order("G1", { accountGoogleSub: SUB });
    const response = await POST(request({ credential: "c" }));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.review).toMatchObject({ phoneOrders: 1, googleOrders: 1, duplicates: 0, total: 2 });
    expect(body.review.fingerprint).toEqual(expect.any(String));
    expect(docs.has(`WindAccountGoogle/${SUB}`)).toBe(false);
    expect(docs.has(`WindAccountPhone/${PHONE}`)).toBe(false);
  });

  it("الطلب الأقدم من إنشاء الحساب يُحسب معتّمًا في الجانبين", async () => {
    // قرار ٢٠٢٦-١٢-٢٧: الصف الأقدم من إنشاء الحساب يظهر معتّمًا — في الهاتف
    // وفي جوجل — ويُحسب في رقم المراجعة لأنه هيظهر فعلًا.
    order("P1", { Phone: PHONE });
    order("OLD", { Phone: PHONE, "Created at": daysAgo(20) });
    order("G1", { accountGoogleSub: SUB });
    order("GOLD", { accountGoogleSub: SUB, "Created at": daysAgo(30) });
    const body = await (await POST(request({ credential: "c" }))).json();
    expect(body.review).toMatchObject({
      phoneOrders: 2, phoneMasked: 1, googleOrders: 2, googleMasked: 1, duplicates: 0, total: 4,
    });
  });

  it("سلة متروكة أو مسودة لا تُحسب في المراجعة", async () => {
    // نفس شكل مستند السلة المتروكة في `Orders`: حالة `abandoned` أو اسم DRAFT-.
    order("P1", { Phone: PHONE });
    order("CART", { Phone: PHONE, "Financial Status": "abandoned" });
    order("DRAFT", { Phone: PHONE, Name: "DRAFT-2026-77" });
    order("CONVERTED", { Phone: PHONE, "Financial Status": "converted" });
    order("G1", { accountGoogleSub: SUB });
    order("GCART", { accountGoogleSub: SUB, "Financial Status": "abandoned" });
    const body = await (await POST(request({ credential: "c" }))).json();
    expect(body.review).toMatchObject({ phoneOrders: 1, googleOrders: 1, duplicates: 0, total: 2 });
  });

  it("طلب أقدم من ستة أشهر لا يظهر ولا يُحسب حتى لو بعد إنشاء الحساب", async () => {
    // حساب قديم (سنة) وطلب عمره ٢٠٠ يوم: بعد إنشاء الحساب، لكن خارج نافذة
    // الـ١٨٢ يومًا اللي صفحة الطلبات بتعرضها — فالمراجعة ما تحسبهوش.
    docs.set(`Customers/${OLD_PHONE}`, { Phone: OLD_PHONE, accountCreatedAt: daysAgo(365) });
    versions.set(`Customers/${OLD_PHONE}`, "v1");
    h.session.mockResolvedValue({ method: "phone", phone: OLD_PHONE });
    order("P_OLD", { Phone: OLD_PHONE, "Created at": daysAgo(200) });
    order("P_NEW", { Phone: OLD_PHONE, "Created at": daysAgo(5) });
    order("G_OLD", { accountGoogleSub: SUB, "Created at": daysAgo(300) });
    const body = await (await POST(request({ credential: "c" }))).json();
    expect(body.review).toMatchObject({ phoneOrders: 1, phoneMasked: 0, googleOrders: 0, total: 1 });
  });

  it("نفس الطلب في الحسابين: يُحسب مرة واحدة", async () => {
    order("SAME", { Phone: PHONE, accountGoogleSub: SUB });
    const body = await (await POST(request({ credential: "c" }))).json();
    expect(body.review).toMatchObject({ phoneOrders: 1, googleOrders: 1, duplicates: 1, total: 1 });
  });

  it("confirm: true بينفّذ الربط بعد تطابق بصمة المراجعة", async () => {
    order("P1", { Phone: PHONE });
    const first = await reviewNow();
    const response = await POST(request({ credential: "c", confirm: true, expected: first.fingerprint }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ success: true, linked: true });
    expect(docs.get(`WindAccountGoogle/${SUB}`).verifiedPhone).toBe(PHONE);
    expect(docs.get(`WindAccountPhone/${PHONE}`).googleSub).toBe(SUB);
  });

  it("confirm بلا بصمة مراجعة: مراجعة جديدة وبلا ربط", async () => {
    order("P1", { Phone: PHONE });
    const response = await POST(request({ credential: "c", confirm: true }));
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body).toMatchObject({ success: false, error: "review_changed" });
    expect(body.review).toMatchObject({ phoneOrders: 1, total: 1 });
    expect(docs.has(`WindAccountGoogle/${SUB}`)).toBe(false);
    expect(docs.has(`WindAccountPhone/${PHONE}`)).toBe(false);
  });

  it("الأرقام اتغيرت بين المراجعة والتأكيد: مراجعة جديدة بدل الربط على أرقام قديمة", async () => {
    order("P1", { Phone: PHONE });
    const first = await reviewNow();
    expect(first).toMatchObject({ phoneOrders: 1, total: 1 });
    // طلب جديد دخل بعد ما العميل شاف المراجعة وقبل ما أكّد.
    order("P2", { Phone: PHONE });
    const response = await POST(request({ credential: "c", confirm: true, expected: first.fingerprint }));
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body).toMatchObject({ success: false, error: "review_changed" });
    expect(body.review).toMatchObject({ phoneOrders: 2, total: 2 });
    expect(body.review.fingerprint).not.toBe(first.fingerprint);
    // ولا كتابة: الربط ما اتنفذش على الأرقام القديمة.
    expect(docs.has(`WindAccountGoogle/${SUB}`)).toBe(false);
    expect(docs.has(`WindAccountPhone/${PHONE}`)).toBe(false);
  });

  it("توكن جوجل غلط: 401 وبلا كتابة", async () => {
    h.google.mockResolvedValue(null);
    const response = await POST(request({ credential: "bad" }));
    expect(response.status).toBe(401);
    expect(docs.has(`WindAccountGoogle/${SUB}`)).toBe(false);
  });

  it("من جلسة جوجل: 409 link_from_phone_required", async () => {
    h.session.mockResolvedValue({ method: "google", sub: SUB });
    const response = await POST(request({ credential: "c" }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: "link_from_phone_required" });
  });

  it("من غير جلسة: 401", async () => {
    h.session.mockResolvedValue(null);
    expect((await POST(request({ credential: "c" }))).status).toBe(401);
  });

  it("من أصل تاني: 403", async () => {
    h.sameOrigin.mockReturnValue(false);
    expect((await POST(request({ credential: "c" }))).status).toBe(403);
  });

  it("تجاوز الحد: 429 بلا قراءة ولا كتابة", async () => {
    h.limited.mockReturnValue(new Response("{}", { status: 429 }));
    expect((await POST(request({ credential: "c" }))).status).toBe(429);
    expect(h.google).not.toHaveBeenCalled();
  });

  it("رقم المراجعة = عدد صفوف قائمة الهاتف بالحرف، بما فيها المعتّمة", async () => {
    // حساب عمره ١٠ أيام، وثلاثة طلبات: واحد بعد الحساب، وواحد قبله (معتّم)،
    // وواحد مسودة سلة (مش صف أصلًا).
    order("P1", { Phone: PHONE, "Created at": daysAgo(5) });
    order("P2", { Phone: PHONE, "Created at": daysAgo(3) });
    order("POLD", { Phone: PHONE, "Created at": daysAgo(20) });
    order("PCART", { Phone: PHONE, "Financial Status": "abandoned" });
    const review = await reviewNow();
    const list = await listAllAccountOrders({ phone: PHONE, accountDateMs: Date.parse(ACCOUNT_DATE) });
    expect(review.phoneOrders).toBe(list.orders.length);
    expect(review.phoneOrders).toBe(3);
    expect(review.phoneMasked).toBe(list.orders.filter((row) => row.masked).length);
    expect(review.phoneMasked).toBe(1);
    expect(review.total).toBe(3);
  });

  it("الصف المعتّم يفضل معتّمًا بعد الربط — الربط ما بيفكّش التعتيم", async () => {
    order("P1", { Phone: PHONE, "Created at": daysAgo(5), "Order Number": 1852 });
    order("POLD", { Phone: PHONE, "Created at": daysAgo(20), "Order Number": 1500,
      lineItems: [{ productTitle: "قديم", price: 100, quantity: 1 }] });
    const first = await reviewNow();
    expect(first).toMatchObject({ phoneOrders: 2, phoneMasked: 1, total: 2 });
    const response = await POST(request({ credential: "c", confirm: true, expected: first.fingerprint }));
    expect(response.status).toBe(200);
    expect(docs.get(`WindAccountGoogle/${SUB}`).verifiedPhone).toBe(PHONE);
    // القائمة بعد الربط: نفس الصفين، والمعتّم لسه بلا رقم ولا حالة ولا منتجات.
    const after = await listAllAccountOrders({ phone: PHONE, accountDateMs: Date.parse(ACCOUNT_DATE) });
    expect(after.orders).toHaveLength(2);
    const masked = after.orders.find((row) => row.masked);
    expect(masked).toMatchObject({ masked: true, orderNumber: null, status: "", items: [] });
    // معرّف الصف المعتّم بصمة، مش معرّف المستند.
    expect(masked.id).toMatch(/^masked-/);
    expect(masked.id).not.toBe("POLD");
    const open = after.orders.find((row) => !row.masked);
    expect(open).toMatchObject({ id: "P1", masked: false, orderNumber: 1852 });
  });

  it("فشل قراءة الطلبات: 503 بلا مراجعة وبلا أي كتابة", async () => {
    const original = store.query;
    store.query = async () => { throw Object.assign(new Error("down"), { code: "ORDER_STORAGE_UNAVAILABLE" }); };
    try {
      const response = await POST(request({ credential: "c" }));
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ success: false, error: "orders_unavailable" });
      // ولا ربط ولا أي كتابة: ممنوع تأكيد على بيانات ناقصة.
      expect(store.commits).toBe(0);
      expect(docs.has(`WindAccountGoogle/${SUB}`)).toBe(false);
      expect(docs.has(`WindAccountPhone/${PHONE}`)).toBe(false);
    } finally { store.query = original; }
  });

  it("فشل قراءة طلبات جوجل وحدها: 503 وبلا أي كتابة", async () => {
    order("P1", { Phone: PHONE });
    const original = store.query;
    store.query = async (collection, options = {}) => {
      if (options.filters?.[0]?.field === "accountGoogleSub") throw new Error("google down");
      return original(collection, options);
    };
    try {
      const response = await POST(request({ credential: "c", confirm: true, expected: "any" }));
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ success: false, error: "orders_unavailable" });
      expect(store.commits).toBe(0);
      expect(docs.has(`WindAccountGoogle/${SUB}`)).toBe(false);
    } finally { store.query = original; }
  });

  it("رقم مرتبط بحساب جوجل آخر: 409 phone_taken", async () => {
    docs.set(`WindAccountPhone/${PHONE}`, { googleSub: "999999" });
    const first = await reviewNow();
    const response = await POST(request({ credential: "c", confirm: true, expected: first.fingerprint }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: "phone_taken" });
  });
});

describe("linkReview مباشرة", () => {
  it("بلا تواريخ حساب: يرفض", async () => {
    docs.delete(`Customers/${PHONE}`);
    expect(await linkReview({ phone: PHONE, googleSub: SUB })).toMatchObject({ ok: false });
  });
});

describe("طلبات حساب جوجل بعد الربط", () => {
  it("طلب جوجل الأقدم من إنشاء الحساب يظهر معتّمًا: بلا رقم ولا حالة ولا منتجات", async () => {
    order("G1", { accountGoogleSub: SUB, "Created at": daysAgo(5), "Order Number": 1852 });
    order("GOLD", {
      accountGoogleSub: SUB, "Created at": daysAgo(20), "Order Number": 1500,
      lineItems: [{ productTitle: "قديم", price: 100, quantity: 1 }],
    });
    const rows = await subOrderRows(SUB, { accountDateMs: Date.parse(ACCOUNT_DATE) });
    expect(rows).toHaveLength(2);
    const masked = rows.find((row) => row.masked);
    expect(masked).toMatchObject({ masked: true, orderNumber: null, status: "", items: [] });
    expect(masked.total).toBe(100); // الإجمالي والتاريخ يبقيان: لا يعرّفان أحدًا
    expect(masked.id).toMatch(/^masked-/);
    expect(masked.id).not.toBe("GOLD");
    const open = rows.find((row) => !row.masked);
    expect(open).toMatchObject({ id: "G1", masked: false, orderNumber: 1852, status: "pending" });
  });

  it("طلب جوجل بلا تاريخ مقروء يفضل مستبعدًا", async () => {
    order("G1", { accountGoogleSub: SUB, "Created at": daysAgo(5) });
    order("GNODATE", { accountGoogleSub: SUB, "Created at": undefined });
    const rows = await subOrderRows(SUB, { accountDateMs: Date.parse(ACCOUNT_DATE) });
    expect(rows.map((row) => row.id)).toEqual(["G1"]);
  });

  it("سلة متروكة أو مسودة لا تظهر", async () => {
    order("G1", { accountGoogleSub: SUB });
    order("GCART", { accountGoogleSub: SUB, "Financial Status": "abandoned" });
    order("GDRAFT", { accountGoogleSub: SUB, attemptOrderId: "a-1" });
    const rows = await subOrderRows(SUB, { accountDateMs: Date.parse(ACCOUNT_DATE) });
    expect(rows.map((row) => row.id)).toEqual(["G1"]);
  });

  it("طلب أقدم من ستة أشهر لا يظهر حتى لو بعد إنشاء الحساب", async () => {
    order("G1", { accountGoogleSub: SUB, "Created at": daysAgo(5) });
    order("GOLD", { accountGoogleSub: SUB, "Created at": daysAgo(200) });
    const rows = await subOrderRows(SUB, { accountDateMs: Date.parse(daysAgo(365)) });
    expect(rows.map((row) => row.id)).toEqual(["G1"]);
  });

  it("بلا تاريخ حساب: الصفوف تظهر معتّمة (fail closed: لا إثبات ملكية)", async () => {
    order("G1", { accountGoogleSub: SUB, "Order Number": 1852 });
    const rows = await subOrderRows(SUB, { accountDateMs: null });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ masked: true, orderNumber: null, status: "" });
  });
});

describe("listAllAccountOrders", () => {
  it("يكمل الصفحات: ١٢ طلبًا تظهر كلها لا أول ١٠", async () => {
    for (let index = 0; index < 12; index += 1) {
      order(`P${String(index).padStart(2, "0")}`, { Phone: PHONE, "Created at": new Date(Date.now() - (index + 1) * 60 * 60 * 1000).toISOString() });
    }
    const result = await listAllAccountOrders({ phone: PHONE, accountDateMs: Date.parse(ACCOUNT_DATE) });
    expect(result.orders).toHaveLength(12);
    expect(result.capped).toBe(false);
    expect(result.error).toBe("");
  });

  it("السقف صريح: النتيجة تقول إن فيه طلبات لم تُقرأ", async () => {
    for (let index = 0; index < 12; index += 1) {
      order(`P${String(index).padStart(2, "0")}`, { Phone: PHONE, "Created at": new Date(Date.now() - (index + 1) * 60 * 60 * 1000).toISOString() });
    }
    const result = await listAllAccountOrders({ phone: PHONE, accountDateMs: Date.parse(ACCOUNT_DATE), max: 10 });
    expect(result.orders).toHaveLength(10);
    expect(result.capped).toBe(true);
  });
});

describe("سقف واحد للمراجعة والقائمة", () => {
  // نفس الرقم لازم يطبق في المراجعة وفي القائمة اللي هتظهر فعلًا، وإلا رقم
  // المراجعة يبقى وعدًا أكبر من اللي هيحصل.
  const manyOrders = (count) => {
    for (let index = 0; index < count; index += 1) {
      order(`P${String(index).padStart(3, "0")}`, {
        Phone: PHONE,
        "Created at": new Date(Date.now() - (index + 1) * 60 * 1000).toISOString(),
      });
    }
  };

  it("حساب فوق ١٠٠ طلب: المراجعة بتعدّهم كلهم، والقائمة بتعرضهم كلهم", async () => {
    manyOrders(150);
    const review = await reviewNow();
    const list = await listAllAccountOrders({ phone: PHONE, accountDateMs: Date.parse(ACCOUNT_DATE) });
    expect(list.orders).toHaveLength(150);
    expect(review.phoneOrders).toBe(150);
    expect(review.total).toBe(150);
    expect(review.capped).toBe(false);
  });

  it("٢٠٠ طلب بالظبط: مش متجاوز في المراجعة ولا في القائمة", async () => {
    manyOrders(200);
    const review = await reviewNow();
    const list = await listAllAccountOrders({ phone: PHONE, accountDateMs: Date.parse(ACCOUNT_DATE) });
    expect(list.orders).toHaveLength(200);
    expect(list.capped).toBe(false);
    expect(review.phoneOrders).toBe(200);
    expect(review.capped).toBe(false);
  });

  it("٢٠١ طلب: متجاوز في الاتنين بنفس الرقم", async () => {
    manyOrders(201);
    const review = await reviewNow();
    const list = await listAllAccountOrders({ phone: PHONE, accountDateMs: Date.parse(ACCOUNT_DATE) });
    expect(list.orders).toHaveLength(200);
    expect(list.capped).toBe(true);
    expect(review.phoneOrders).toBe(200);
    expect(review.capped).toBe(true);
  });

  it("جانب جوجل: ٢٠٠ بالظبط مش متجاوز، و٢٠١ متجاوز", async () => {
    const googleOrders = (count) => {
      for (let index = 0; index < count; index += 1) {
        order(`G${String(index).padStart(3, "0")}`, {
          accountGoogleSub: SUB,
          "Created at": new Date(Date.now() - (index + 1) * 60 * 1000).toISOString(),
        });
      }
    };
    googleOrders(200);
    const exact = await reviewNow();
    expect(exact.googleOrders).toBe(200);
    expect(exact.capped).toBe(false);
    order("G200", { accountGoogleSub: SUB, "Created at": new Date(Date.now() - 500 * 60 * 1000).toISOString() });
    const over = await reviewNow();
    expect(over.googleOrders).toBe(200);
    expect(over.capped).toBe(true);
  });

  it("فوق السقف: الاتنين بيقفوا عند نفس الرقم ويقولوا capped", async () => {
    manyOrders(210);
    const review = await reviewNow();
    const list = await listAllAccountOrders({ phone: PHONE, accountDateMs: Date.parse(ACCOUNT_DATE) });
    expect(list.orders).toHaveLength(200);
    expect(list.capped).toBe(true);
    expect(review.phoneOrders).toBe(200);
    expect(review.total).toBe(200);
    expect(review.capped).toBe(true);
  });
});
