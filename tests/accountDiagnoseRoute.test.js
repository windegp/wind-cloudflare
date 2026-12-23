// مسار التشخيص: جلسة صحيحة ترجع الحقول، وبلا جلسة 401، ولا كتابة إطلاقًا.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  readSession: vi.fn(),
  readSessionFromRequest: vi.fn(),
  sessionIsValid: vi.fn(),
  store: { get: vi.fn(), query: vi.fn(), commit: vi.fn() },
}));

vi.mock("@/lib/otpStore", () => ({ readSession: mocks.readSession }));
vi.mock("@/lib/customerSession", () => ({
  readSessionFromRequest: mocks.readSessionFromRequest,
  sessionIsValid: mocks.sessionIsValid,
}));
vi.mock("@/lib/serverOrderStore", () => ({ serverOrderStore: mocks.store }));

import { GET } from "@/app/api/account/diagnose/route";

const PHONE = "01055351494";
const URL_ = "https://www.windeg.com/api/account/diagnose";
const STORED = "2026-12-23T07:55:40.000Z";
const ORDER_ROW = { id: "ord-1862", data: { Phone: PHONE, "Created at": "2026-12-22 18:30:00", "Order Number": 1862 } };

function call(headers = {}) {
  return GET(new Request(URL_, { headers }));
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.ACCOUNT_SESSION_SECRET = "diagnose-secret";
  mocks.readSessionFromRequest.mockResolvedValue({ sessionId: "session-1" });
  mocks.readSession.mockResolvedValue({
    data: { phone: PHONE, createdAt: Date.now() - 1000, expiresAt: Date.now() + 60000 },
    version: "v1",
  });
  mocks.sessionIsValid.mockReturnValue(true);
  mocks.store.get.mockResolvedValue({ data: { accountCreatedAt: STORED }, version: "v1" });
  mocks.store.query.mockImplementation(async (_collection, options) => {
    const filter = options?.filters?.[0];
    return filter?.value === PHONE ? [ORDER_ROW] : [];
  });
});

describe("GET /api/account/diagnose", () => {
  it("جلسة صحيحة: يرجّع التاريخ المخزَّن والطلبات وقرار التعتيم", async () => {
    const response = await call();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.readOnly).toBe(true);
    expect(body.account.storedValue).toBe(STORED);
    expect(body.account.storedMs).toBe(Date.parse(STORED));
    expect(body.account.source).toBe("stored");
    expect(body.account.resolvedMs).toBe(Date.parse(STORED));
    expect(body.variants).toEqual([PHONE, "+201055351494", "201055351494", "00201055351494"]);
    expect(body.assumedOrderTimeZone).toBe("Africa/Cairo");
    expect(body.oldestOrder.orderNumber).toBe(1862);
    // 18:30 القاهرة = 16:30Z — التوقيت الصريح لا توقيت التنفيذ.
    expect(body.oldestOrder.createdAtMs).toBe(Date.parse("2026-12-22T16:30:00Z"));
    expect(body.decision).toEqual({ orderNumber: 1862, masked: true, reason: "order_before_account" });
    expect(body.errors).toEqual([]);
  });

  it("لا يكتب شيئًا", async () => {
    await call();
    expect(mocks.store.commit).not.toHaveBeenCalled();
  });

  it("بلا جلسة: 401 ولا قراءة لأي بيانات", async () => {
    mocks.readSessionFromRequest.mockResolvedValue(null);
    const response = await call();
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized" });
    expect(mocks.store.get).not.toHaveBeenCalled();
    expect(mocks.store.query).not.toHaveBeenCalled();
    expect(mocks.store.commit).not.toHaveBeenCalled();
  });

  it("جلسة منتهية: 401", async () => {
    mocks.sessionIsValid.mockReturnValue(false);
    const response = await call();
    expect(response.status).toBe(401);
    expect(mocks.store.query).not.toHaveBeenCalled();
  });

  it("لا تاريخ مخزَّن: المصدر أقدم طلب والقرار غير معتَّم", async () => {
    mocks.store.get.mockResolvedValue({ data: {}, version: "v1" });
    const response = await call();
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.account.storedValue).toBeNull();
    expect(body.account.source).toBe("oldest_order");
    expect(body.account.resolvedMs).toBe(Date.parse("2026-12-22T16:30:00Z"));
    expect(body.decision).toEqual({ orderNumber: 1862, masked: false, reason: "order_at_or_after_account" });
  });

  it("فشل استعلام الطلبات يظهر كخطأ ولا يُسقط الرد", async () => {
    mocks.store.query.mockImplementation(async (collection) => {
      if (collection === "Orders") {
        const error = new Error("boom");
        error.code = "ORDER_STORAGE_UNAVAILABLE";
        throw error;
      }
      return [];
    });
    const response = await call();
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.account.storedValue).toBe(STORED);
    expect(body.orders).toEqual([]);
    expect(body.errors[0]).toMatchObject({ stage: "orders_query", code: "ORDER_STORAGE_UNAVAILABLE" });
  });
});
