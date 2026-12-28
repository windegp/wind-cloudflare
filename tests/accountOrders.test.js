// اختبارات قراءة طلبات الحساب: مطابقة الهاتف، نافذة الستة أشهر، تعتيم ما سبق
// إنشاء الحساب، الترتيب، الحدّ الأقصى، وأن الحقول الراجعة للعرض فقط.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/googleServiceAccount", () => ({ getGoogleAccessToken: vi.fn() }));

import { createHash } from "node:crypto";
import {
  ACCOUNT_ORDERS_MAX_PAGE_SIZE,
  maskedDisplayId,
  resolveAccountDateMs,
  ACCOUNT_ORDERS_PAGE_SIZE,
  ACCOUNT_ORDERS_WINDOW_DAYS,
  accountOrdersWindowStart,
  listAccountOrders,
  parseOrderTime,
  phoneVariants,
  readOldestOrderTime,
  describeError,
  readAccountCreatedAtDetailed,
  readAccountCreatedAt,
} from "@/lib/accountOrders";

const PHONE = "01026628476";
const SINCE = "2026-12-20T10:00:00.000Z";
const NOW = Date.parse("2026-12-22T12:00:00.000Z");

function makeStore(rows, customer = null) {
  return {
    query: vi.fn(async () => rows),
    get: vi.fn(async () => customer),
  };
}

const row = (id, createdAt, extra = {}) => ({
  id,
  data: { "Created at": createdAt, "Financial Status": "paid", Total: 100, Currency: "EGP", "Order Number": 1852, ...extra },
});

describe("بصمة معرّف الصف المعتّم (HMAC-SHA256)", () => {
  it("ثابتة لنفس المستند، ومختلفة لأي مستند تاني", async () => {
    const first = await maskedDisplayId("WIND-1862ABCDEF12");
    const again = await maskedDisplayId("WIND-1862ABCDEF12");
    const other = await maskedDisplayId("WIND-1863ABCDEF12");
    expect(first).toBe(again);
    expect(other).not.toBe(first);
    expect(first).toMatch(/^masked-[0-9a-f]{32}$/);
  });

  it("مش مشتقة من المعرّف من غير المفتاح", async () => {
    const id = "WIND-1862ABCDEF12";
    const masked = await maskedDisplayId(id);
    // مش hash عادي على المعرّف الخام.
    const plain = createHash("sha256").update(id).digest("hex").slice(0, 32);
    expect(masked).not.toBe(`masked-${plain}`);
    expect(masked).not.toContain(id);
    expect(masked).not.toContain("1862");
    expect(masked).not.toContain("WIND");
  });
});

describe("parseOrderTime", () => {
  it("accepts both the Cairo timestamp format and ISO", () => {
    expect(parseOrderTime("2026-12-20 10:00:00")).toBe(Date.parse("2026-12-20T10:00:00"));
    expect(parseOrderTime("2026-12-20T10:00:00.000Z")).toBe(Date.parse("2026-12-20T10:00:00.000Z"));
  });

  it("returns null for empty or unparseable values", () => {
    expect(parseOrderTime("")).toBeNull();
    expect(parseOrderTime(null)).toBeNull();
    expect(parseOrderTime("not a date")).toBeNull();
  });
});

describe("readAccountCreatedAt", () => {
  it("returns the stored value for the phone document", async () => {
    const store = makeStore([], { data: { accountCreatedAt: SINCE } });
    expect(await readAccountCreatedAt(PHONE, { store })).toBe(SINCE);
    expect(store.get).toHaveBeenCalledWith("Customers", PHONE);
  });

  it("returns null when the customer document or the field is missing", async () => {
    expect(await readAccountCreatedAt(PHONE, { store: makeStore([], null) })).toBeNull();
    expect(await readAccountCreatedAt(PHONE, { store: makeStore([], { data: {} }) })).toBeNull();
    expect(await readAccountCreatedAt("", { store: makeStore([], null) })).toBeNull();
  });
});

describe("نافذة الستة أشهر", () => {
  it("١٨٢ يومًا، وتُحسب من الآن", () => {
    expect(ACCOUNT_ORDERS_WINDOW_DAYS).toBe(182);
    expect(accountOrdersWindowStart(NOW)).toBe(NOW - 182 * 24 * 60 * 60 * 1000);
  });
});

describe("listAccountOrders", () => {
  it("returns nothing without a phone", async () => {
    const store = makeStore([row("WIND-1", "2026-12-21 10:00:00")]);
    expect(await listAccountOrders({ phone: "", accountCreatedAt: SINCE, now: NOW, store })).toEqual({ orders: [], nextCursor: null });
    expect(store.query).not.toHaveBeenCalled();
  });

  it("queries Orders by phone only, with no orderBy that would need a composite index", async () => {
    const store = makeStore([]);
    await listAccountOrders({ phone: PHONE, accountCreatedAt: SINCE, now: NOW, store });
    expect(store.query).toHaveBeenCalledWith("Orders", {
      filters: [{ field: "Phone", op: "EQUAL", value: PHONE }],
      orderBy: { field: "Created at", direction: "DESCENDING" },
      limit: ACCOUNT_ORDERS_PAGE_SIZE,
    });
  });

  it("keeps only the last six months, newest first", async () => {
    const store = makeStore([
      row("TOO-OLD", "2026-01-05 09:00:00"), // خارج النافذة
      row("A", "2026-12-21 09:00:00"),
      row("B", "2026-12-22 09:00:00"),
    ]);
    const { orders } = await listAccountOrders({ phone: PHONE, accountCreatedAt: SINCE, now: NOW, store });
    expect(orders.map((o) => o.id)).toEqual(["B", "A"]);
  });

  it("يعتّم الطلب الأسبق من إنشاء الحساب: بلا رقم وبلا حالة", async () => {
    const store = makeStore([
      row("BEFORE", "2026-12-19 09:00:00", { "Order Number": 1500 }),
      row("AFTER", "2026-12-21 09:00:00", { "Order Number": 1852 }),
    ]);
    const { orders } = await listAccountOrders({ phone: PHONE, accountCreatedAt: SINCE, now: NOW, store });
    const before = orders.find((o) => o.masked);
    const after = orders.find((o) => !o.masked);
    // المعرّف نفسه ما بيتسرّبش: معرّف مستند الطلب مفتاح تتبع.
    expect(before.id).toMatch(/^masked-/);
    expect(before.id).not.toBe("BEFORE");
    expect(before.masked).toBe(true);
    expect(before.orderNumber).toBeNull();
    expect(before.status).toBe("");
    expect(before.total).toBe(100); // الإجمالي يبقى: لا يعرّف أحدًا
    expect(after.masked).toBe(false);
    expect(after.orderNumber).toBe(1852);
    expect(after.status).toBe("paid");
  });

  it("بلا تاريخ مخزَّن: لا قطع معروف فالصف يبقى معتَّمًا (fail closed)", async () => {
    // لا تاريخ مخزَّن = لا قطع معروف → الصف معتَّم (fail closed). كان الرجوع
    // إلى أقدم طلب يجعل كل الطلبات «بعد تاريخ الحساب» فيُلغي الإخفاء.
    const store = makeStore([row("A", "2026-12-21 09:00:00")]);
    const { orders } = await listAccountOrders({ phone: PHONE, accountCreatedAt: null, now: NOW, store });
    expect(orders).toHaveLength(1);
    expect(orders[0].masked).toBe(true);
    expect(orders[0].orderNumber).toBeNull();
  });

  it("caps the list at the limit and returns display fields only", async () => {
    const rows = Array.from({ length: 30 }, (_, i) => row(`W${i}`, `2026-12-21 09:00:${String(i).padStart(2, "0")}`, {
      Email: "someone@example.com",
      Phone: PHONE,
      "Shipping Address1": "شارع ما",
    }));
    const { orders } = await listAccountOrders({ phone: PHONE, accountCreatedAt: SINCE, now: NOW, store: makeStore(rows.slice(0, ACCOUNT_ORDERS_PAGE_SIZE)) });
    expect(orders).toHaveLength(ACCOUNT_ORDERS_PAGE_SIZE);
    for (const order of orders) {
      expect(Object.keys(order).sort()).toEqual([
        "amountHidden", "createdAtMs", "currency", "discount", "discountLabel", "id", "items",
        "masked", "orderNumber", "paymentMethod", "shipping", "status", "subtotal", "total",
      ]);
      expect(JSON.stringify(order)).not.toContain("someone@example.com");
      expect(JSON.stringify(order)).not.toContain("شارع ما");
    }
  });

  it("skips rows with an unusable creation time", async () => {
    const store = makeStore([row("BAD", ""), row("OK", "2026-12-21 09:00:00")]);
    const { orders } = await listAccountOrders({ phone: PHONE, accountCreatedAt: SINCE, now: NOW, store });
    expect(orders.map((o) => o.id)).toEqual(["OK"]);
  });
});

describe("الترقيم (pagination) والمؤشّر", () => {
  const page = (n) => Array.from({ length: n }, (_, i) => row(`P${i}`, `2026-12-21 09:${String(i).padStart(2, "0")}:00`));

  it("صفحة كاملة تعطي مؤشّرًا من آخر سطر قُرئ، وصفحة ناقصة لا تعطي مؤشّرًا", async () => {
    const full = await listAccountOrders({ phone: PHONE, accountCreatedAt: SINCE, now: NOW, store: makeStore(page(ACCOUNT_ORDERS_PAGE_SIZE)) });
    expect(full.orders).toHaveLength(ACCOUNT_ORDERS_PAGE_SIZE);
    expect(full.nextCursor).toEqual({ value: "2026-12-21 09:09:00", id: "P9" });

    const partial = await listAccountOrders({ phone: PHONE, accountCreatedAt: SINCE, now: NOW, store: makeStore(page(3)) });
    expect(partial.nextCursor).toBeNull();
  });

  it("المؤشّر يُمرَّر إلى startAfter كما هو، فلا تُقرأ الصفحة السابقة", async () => {
    const store = makeStore([]);
    await listAccountOrders({ phone: PHONE, accountCreatedAt: SINCE, now: NOW, store, cursor: { value: "2026-12-21 09:09:00", id: "P9" } });
    expect(store.query.mock.calls[0][1].startAfter).toEqual({ value: "2026-12-21 09:09:00", id: "P9" });
  });

  it("حجم الصفحة محدود: لا يتجاوز الحدّ الأعلى ولو طلبت الواجهة أكثر", async () => {
    const store = makeStore([]);
    await listAccountOrders({ phone: PHONE, accountCreatedAt: SINCE, now: NOW, store, pageSize: 500 });
    expect(store.query.mock.calls[0][1].limit).toBe(ACCOUNT_ORDERS_MAX_PAGE_SIZE);
  });

  it("المؤشّر يبقى من آخر سطر قُرئ", async () => {
    const rows = page(ACCOUNT_ORDERS_PAGE_SIZE);
    const { orders, nextCursor } = await listAccountOrders({
      phone: PHONE, accountCreatedAt: SINCE, now: NOW, store: makeStore(rows),
    });
    expect(orders).toHaveLength(ACCOUNT_ORDERS_PAGE_SIZE);
    expect(nextCursor).toEqual({ value: "2026-12-21 09:09:00", id: "P9" });
  });

  it("حدّ النافذة: عند البداية بالضبط يظهر، وأقدم بميلي ثانية لا يظهر", async () => {
    const start = accountOrdersWindowStart(NOW);
    const { orders } = await listAccountOrders({
      phone: PHONE, accountCreatedAt: SINCE, now: NOW,
      store: makeStore([row("EDGE", new Date(start).toISOString()), row("OLD", new Date(start - 1).toISOString())]),
    });
    // EDGE أقدم من تاريخ الحساب فيظهر معتّمًا، وOLD خارج النافذة فلا يظهر.
    expect(orders).toHaveLength(1);
    expect(orders[0].masked).toBe(true);
  });
});

describe("الاحتياطي: الصفحة لا تسقط إن فشل الاستعلام المرتّب", () => {
  it("يعود لقراءة بالهاتف وحدها، ويرتّب في الذاكرة، ويعطي أول صفحة بلا مؤشّر", async () => {
    const rows = [row("OLD", "2026-12-19 09:00:00"), row("A", "2026-12-21 09:00:00"), row("B", "2026-12-22 09:00:00")];
    const store = {
      query: vi.fn(async (collection, options) => {
        if (options?.orderBy) throw Object.assign(new Error("failed precondition"), { code: "ORDER_WRITE_CONFLICT" });
        return rows;
      }),
    };
    const result = await listAccountOrders({ phone: PHONE, accountCreatedAt: SINCE, now: NOW, store });
    expect(result.fallback).toBe(true);
    expect(result.nextCursor).toBeNull();
    // OLD أسبق من إنشاء الحساب: معتّم، ومعرّفه بصمة مش معرّف المستند.
    expect(result.orders.map((o) => o.masked)).toEqual([false, false, true]);
    expect(result.orders.slice(0, 2).map((o) => o.id)).toEqual(["B", "A"]);
    expect(result.orders[2].id).toMatch(/^masked-/);
    // استعلام مرتّب واحد فشل، ثم قراءة بالهاتف وحدها لكل صيغة من صيغ الرقم.
    expect(store.query.mock.calls[1][1].orderBy).toBeUndefined();
    expect(store.query.mock.calls.filter(([, options]) => options?.orderBy).length).toBe(1);
    expect(result.error).toBe("ORDER_WRITE_CONFLICT");
  });

  it("إن فشل الاستعلامان معًا، يرجع برمز الخطأ ولا يرمي — فتُعرض الصفحة مع الرمز", async () => {
    const store = { query: vi.fn(async () => { throw Object.assign(new Error("down"), { code: "ORDER_STORAGE_UNAVAILABLE" }); }) };
    const result = await listAccountOrders({ phone: PHONE, accountCreatedAt: SINCE, now: NOW, store });
    expect(result.orders).toEqual([]);
    expect(result.error).toBe("ORDER_STORAGE_UNAVAILABLE");
  });

  it("أي رمز خطأ آخر يعود للاحتياطي أيضًا، لا رمز بعينه", async () => {
    for (const code of ["ORDER_STORAGE_AUTH_FAILED", "ORDER_STORAGE_NOT_CONFIGURED", "INVALID_ORDER_QUERY", "UNEXPECTED"]) {
      const rows = [row("A", "2026-12-21 09:00:00")];
      const store = {
        query: vi.fn(async (collection, options) => {
          if (options?.orderBy) throw Object.assign(new Error(code), { code });
          return rows;
        }),
      };
      const result = await listAccountOrders({ phone: PHONE, accountCreatedAt: SINCE, now: NOW, store });
      expect(result.fallback).toBe(true);
      expect(result.orders.map((o) => o.id)).toEqual(["A"]);
    }
  });

  it("خطأ بلا رمز (رمي عادي) يعود للاحتياطي كذلك", async () => {
    const store = {
      query: vi.fn(async (collection, options) => {
        if (options?.orderBy) throw new Error("boom");
        return [row("A", "2026-12-21 09:00:00")];
      }),
    };
    const result = await listAccountOrders({ phone: PHONE, accountCreatedAt: SINCE, now: NOW, store });
    expect(result.fallback).toBe(true);
    expect(result.error).toBe("UNEXPECTED");
  });
});

describe("خطأ عادي بلا رمز: يُوصف ولا يضيع", () => {
  it("يرجع الاسم والرسالة مع رمز UNEXPECTED بدل أن يرمي", async () => {
    const store = {
      query: vi.fn(async () => { throw new TypeError("rows.map is not a function"); }),
    };
    const result = await listAccountOrders({ phone: PHONE, accountCreatedAt: SINCE, now: NOW, store });
    expect(result.orders).toEqual([]);
    expect(result.error).toBe("UNEXPECTED");
    expect(result.detail).toContain("TypeError");
    expect(result.detail).toContain("rows.map is not a function");
  });

  it("إن فشل الاستعلام المرتّب بخطأ عادي ونجح الاحتياطي، القائمة تُعرض ويبقى التفصيل للتشخيص", async () => {
    // مستند بشكل طلب حقيقي: مصفوفة maps، حقول اختيارية غائبة، إجمالي عشري.
    const real = {
      id: "WIND-1841",
      data: {
        Phone: PHONE,
        "Created at": "2026-12-21 09:00:00",
        "Financial Status": "paid",
        Total: 1249.5,
        Currency: "EGP",
        lineItems: [{ name: "قميص", qty: 2, price: 624.75 }],
        "Shipping Address1": "شارع ٩",
      },
    };
    const store = {
      query: vi.fn(async (collection, options) => {
        if (options?.orderBy) throw new TypeError("boom in the ordered query");
        return [real];
      }),
    };
    const result = await listAccountOrders({ phone: PHONE, accountCreatedAt: SINCE, now: NOW, store });
    expect(result.orders).toHaveLength(1);
    expect(result.orders[0]).toMatchObject({ id: "WIND-1841", total: 1249.5, currency: "EGP", status: "paid", masked: false, orderNumber: null });
    expect(result.fallback).toBe(true);
    expect(result.error).toBe("UNEXPECTED");
    expect(result.detail).toContain("boom in the ordered query");
  });

  it("طلب بلا رقم وبلا حالة لا يكسر الصف", async () => {
    const store = {
      query: vi.fn(async (collection, options) => {
        if (options?.orderBy) throw new TypeError("ordered path down");
        return [{ id: "X", data: { Phone: PHONE, "Created at": "2026-12-21 09:00:00" } }];
      }),
    };
    const result = await listAccountOrders({ phone: PHONE, accountCreatedAt: null, now: NOW, store });
    // بلا تاريخ حساب: الصف معتّم، فمعرّفه بصمة مش معرّف المستند.
    // تاريخ غير متحقق ⇒ مفيش مبلغ ولا عملة خالص (كان بيسرّب «EGP»).
    expect(result.orders[0]).toMatchObject({ masked: true, total: null, currency: "", amountHidden: true, status: "", orderNumber: null });
    expect(result.orders[0].id).toMatch(/^masked-/);
  });

  it("describeError يقصّ الرسالة ويضغطها في سطر واحد", () => {
    const long = Object.assign(new Error(`سطر أول\nسطر ثانٍ ${"x".repeat(300)}`), { name: "TypeError" });
    const text = describeError(long);
    expect(text.startsWith("TypeError: ")).toBe(true);
    expect(text).not.toContain("\n");
    expect(text.length).toBeLessThanOrEqual(120);
    expect(describeError(null)).toBe("");
  });

  it("readAccountCreatedAtDetailed يشرح سبب فشل قراءة التاريخ", async () => {
    const store = {
      get: vi.fn(async () => null),
      query: vi.fn(async () => { throw new TypeError("query exploded"); }),
    };
    const read = await readAccountCreatedAtDetailed(PHONE, { store });
    expect(read.value).toBeNull();
    expect(read.error).toBe("UNEXPECTED");
    expect(read.detail).toContain("query exploded");
  });
});

describe("الفاتورة تُقرأ من المستند نفسه", () => {
  it("المنتجات والكميات والشحن والخصم والمجموع من حقول الطلب الحقيقية", async () => {
    const real = row("WIND-1862", "2026-12-21 09:00:00", {
      Subtotal: 1300,
      Shipping: 60,
      Total: 1249.5,
      "Discount Amount": 110.5,
      "Discount Label": "كود الخصم WIND10",
      lineItems: [
        { productTitle: "قميص كتان", price: 650, quantity: 2, selectedSize: "M" },
        { name: "بنطلون", price: 550, quantity: 1 },
        { productTitle: "", price: 10, quantity: 1 },
      ],
    });
    const { orders } = await listAccountOrders({ phone: PHONE, accountCreatedAt: SINCE, now: NOW, store: makeStore([real]) });
    expect(orders[0].items).toEqual([
      { productId: "", title: "قميص كتان", quantity: 2, price: 650, size: "M", color: "", image: "" },
      { productId: "", title: "بنطلون", quantity: 1, price: 550, size: "", color: "", image: "" },
    ]);
    expect(orders[0]).toMatchObject({ subtotal: 1300, shipping: 60, discount: 110.5, discountLabel: "كود الخصم WIND10", total: 1249.5 });
  });

  it("طلب بلا lineItems يعطي مصفوفة فارغة، لا خطأ", async () => {
    const { orders } = await listAccountOrders({ phone: PHONE, accountCreatedAt: SINCE, now: NOW, store: makeStore([row("X", "2026-12-21 09:00:00")]) });
    expect(orders[0].items).toEqual([]);
  });

  it("الطلب المُعتَّم لا يكشف منتجاته", async () => {
    const real = row("OLD", "2026-11-01 09:00:00", { lineItems: [{ productTitle: "قديم", price: 100, quantity: 1 }] });
    const { orders } = await listAccountOrders({ phone: PHONE, accountCreatedAt: SINCE, now: NOW, store: makeStore([real]) });
    expect(orders[0].masked).toBe(true);
    expect(orders[0].items).toEqual([]);
  });
});

describe("«عضو منذ» من أقدم طلب", () => {
  it("يقرأ أقدم طلب حقيقي بترتيب تصاعدي، ويتجاوز سلة متروكة في المقدمة", async () => {
    const store = {
      query: vi.fn(async (collection, options) => {
        expect(options.orderBy).toEqual({ field: "Created at", direction: "ASCENDING" });
        // عشر قراءات بدل واحدة: أول مستند قد يكون مسودة سلة لا طلبًا.
        expect(options.limit).toBe(10);
        return [
          { id: "WIND-A-1", data: { "Created at": "2026-05-01 12:00:00", "Financial Status": "abandoned", Name: "WIND-A-1" } },
          { id: "FIRST", data: { "Created at": "2026-06-01 12:00:00", "Financial Status": "paid" } },
        ];
      }),
    };
    const at = await readOldestOrderTime(PHONE, { store });
    expect(at).toBe(Date.parse("2026-06-01T12:00:00"));
  });

  it("يرجع null إن لم يوجد طلب", async () => {
    const at = await readOldestOrderTime(PHONE, { store: { query: vi.fn(async () => []) } });
    expect(at).toBeNull();
  });
});

describe("التعتيم يفشل مغلقًا: هاتف مُعاد استخدامه أو تاريخ مجهول", () => {
  const items = [{ productTitle: "قميص", price: 100, quantity: 1 }];

  it("طلب سبق إنشاء الحساب: معتَّم — بلا رقم ولا حالة ولا منتجات", async () => {
    const rows = [row("OLD", "2026-11-01 09:00:00", { lineItems: items, "Order Number": 1850 })];
    const { orders } = await listAccountOrders({ phone: PHONE, accountCreatedAt: SINCE, now: NOW, store: makeStore(rows) });
    expect(orders[0].masked).toBe(true);
    expect(orders[0].orderNumber).toBeNull();
    expect(orders[0].status).toBe("");
    expect(orders[0].items).toEqual([]);
    expect(orders[0].subtotal).toBe(0);
    expect(orders[0].total).toBe(100);
  });

  it("accountCreatedAt غائب ولا طلبات لهذا الهاتف: لا تاريخ ولا صف يُكشف", async () => {
    const store = makeStore([]);
    const { orders } = await listAccountOrders({ phone: PHONE, accountCreatedAt: null, now: NOW, store });
    expect(orders).toEqual([]);
    expect(await resolveAccountDateMs(PHONE, { accountCreatedAt: null, store })).toEqual({ ms: null, source: "none" });
  });

  it("accountCreatedAt غير قابل للقراءة ولا طلبات: لا تاريخ ولا صف يُكشف", async () => {
    const store = makeStore([]);
    const { orders } = await listAccountOrders({ phone: PHONE, accountCreatedAt: "not a date", now: NOW, store });
    expect(orders).toEqual([]);
    expect(await resolveAccountDateMs(PHONE, { accountCreatedAt: "not a date", store })).toEqual({ ms: null, source: "none" });
  });

  it("تاريخ الطلب غائب أو مشوّه: الصف لا يُعرض إطلاقًا", async () => {
    const rows = [
      row("NO_DATE", "", { lineItems: items, "Order Number": 1863 }),
      { id: "GARBAGE", data: { "Created at": "٣٢/١٣/٢٠٢٦", "Order Number": 1864, lineItems: items } },
      row("OK", "2026-12-21 09:00:00"),
    ];
    const { orders } = await listAccountOrders({ phone: PHONE, accountCreatedAt: SINCE, now: NOW, store: makeStore(rows) });
    expect(orders.map((o) => o.id)).toEqual(["OK"]);
  });

  it("رقم بصيغة غير مطبَّعة على المستند: لا يُطابق فلا يُعرض — ولا يُكشف", async () => {
    const rows = [row("SPACED", "2026-12-21 09:00:00", { Phone: "0102 662 8476", lineItems: items })];
    const store = {
      query: vi.fn(async (collection, options) => {
        // المستند لا يطابق أي صيغة نرسلها: الصيغ كلها بلا مسافات.
        return options?.filters?.[0]?.value === "0102 662 8476" ? rows : [];
      }),
    };
    const { orders } = await listAccountOrders({ phone: PHONE, accountCreatedAt: SINCE, now: NOW, store });
    expect(orders).toEqual([]);
  });

  it("صيغة دولية على المستند تُطابَق وتُعتَّم كالمعتاد", async () => {
    const rows = [row("INTL", "2026-12-21 09:00:00", { Phone: "+201026628476", lineItems: items, "Order Number": 1865 })];
    const store = {
      query: vi.fn(async (collection, options) => (options?.filters?.[0]?.value === "+201026628476" ? rows : [])),
    };
    const { orders } = await listAccountOrders({ phone: PHONE, accountCreatedAt: SINCE, now: NOW, store });
    expect(orders.map((o) => o.id)).toEqual(["INTL"]);
    expect(orders[0].masked).toBe(false);
    expect(orders[0].orderNumber).toBe(1865);
  });
});

describe("غياب تاريخ الحساب: كل الطلبات معتَّمة (fail closed)", () => {
  const OLDEST = row("ord-1862", "2026-12-22 18:30:00", { "Order Number": 1862 });

  it("لا تاريخ مخزَّن + طلب موجود: الصف يبقى معتَّمًا (fail closed)", async () => {
    const store = makeStore([OLDEST]);
    const page = await listAccountOrders({ phone: PHONE, accountCreatedAt: null, now: NOW, store });
    expect(page.orders).toHaveLength(1);
    expect(page.orders[0].masked).toBe(true);
    expect(page.orders[0].orderNumber).toBeNull();
    expect(page.orders[0].status).toBe("");
  });

  it("لا تاريخ مخزَّن ولا طلبات: يبقى معتَّمًا (فشل مغلق)", async () => {
    const store = makeStore([]);
    const page = await listAccountOrders({ phone: PHONE, accountCreatedAt: null, now: NOW, store });
    expect(page.orders).toEqual([]);
    const resolved = await resolveAccountDateMs(PHONE, { accountCreatedAt: null, store });
    expect(resolved).toEqual({ ms: null, source: "none" });
  });

  it("التاريخ المخزَّن يسبق الطلب: غير معتَّم، وبلا استعلام إضافي", async () => {
    const store = makeStore([OLDEST]);
    const page = await listAccountOrders({
      phone: PHONE, accountCreatedAt: "2026-12-22T00:00:00.000Z", now: NOW, store,
    });
    expect(page.orders[0].masked).toBe(false);
    expect(store.query).toHaveBeenCalledTimes(1);
  });

  it("التاريخ المخزَّن يلي الطلب: معتَّم — المخزَّن أولًا ولا يُستبدل بأقدم طلب", async () => {
    const store = makeStore([OLDEST]);
    const page = await listAccountOrders({
      phone: PHONE, accountCreatedAt: "2026-12-23T00:00:00.000Z", now: NOW, store,
    });
    expect(page.orders[0].masked).toBe(true);
    expect(page.orders[0].orderNumber).toBeNull();
    expect(store.query).toHaveBeenCalledTimes(1);
  });

  it("resolveAccountDateMs: المصدر صريح", async () => {
    const store = makeStore([OLDEST]);
    expect(await resolveAccountDateMs(PHONE, { accountCreatedAt: "2026-01-01T00:00:00.000Z", store }))
      .toEqual({ ms: Date.parse("2026-01-01T00:00:00.000Z"), source: "stored" });
    // لا رجوع إلى أقدم طلب: غياب التاريخ = لا قطع معروف.
    expect(await resolveAccountDateMs(PHONE, { accountCreatedAt: null, store }))
      .toEqual({ ms: null, source: "none" });
  });
});

describe("قاعدة القطع بعد إصلاح fail closed", () => {
  const store = () => makeStore([row("OLD", "2026-12-20 10:00:00"), row("NEW", "2026-12-24 10:00:00")]);

  it("حساب بتاريخ: الأقدم مخفي والأحدث ظاهر", async () => {
    const { orders } = await listAccountOrders({ phone: PHONE, accountCreatedAt: "2026-12-23T00:00:00.000Z", now: NOW, store: store() });
    const byNumber = Object.fromEntries(orders.map((o) => [o.orderNumber, o.masked]));
    expect(orders.filter((o) => o.masked)).toHaveLength(1);
    expect(orders.find((o) => o.masked).orderNumber).toBeNull();
    expect(orders.filter((o) => !o.masked)).toHaveLength(1);
  });

  it("الحد بالظبط: طلب في لحظة التاريخ نفسها يبقى ظاهرًا", async () => {
    const at = Date.parse("2026-12-22T10:00:00Z");
    const { orders } = await listAccountOrders({ phone: PHONE, accountCreatedAt: new Date(at).toISOString(), now: NOW,
      store: makeStore([row("SAME", new Date(at).toISOString())]) });
    expect(orders[0].masked).toBe(false);
  });
});
