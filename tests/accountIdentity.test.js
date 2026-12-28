// هوية الحساب: الطلبات القديمة تظهر فقط لما الرقم متحقق في الجلسة الحالية
// والبريد المربوط مطابق للمحفوظ. أي اختلاف = عميل جديد بلا طلبات قديمة.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/googleServiceAccount", () => ({ getGoogleAccessToken: vi.fn() }));

import { IDENTITY_STATUS, bindVerifiedIdentity, identityEmail, resolveIdentity } from "@/lib/accountIdentity";
import { PHONE_PROFILES } from "@/lib/accountLink";

const PHONE = "01012345678";
const OTHER = "01198765432";
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days) => new Date(Date.now() - days * DAY).toISOString();
const key = (c, id) => `${c}/${id}`;

let docs;
let broken;
const store = () => ({
  get: async (c, id) => {
    if (broken) throw Object.assign(new Error("down"), { code: "STORE_DOWN" });
    return docs.has(key(c, id)) ? { id, data: structuredClone(docs.get(key(c, id))), version: "v1" } : null;
  },
  query: async (collection, options = {}) => {
    if (broken) throw Object.assign(new Error("down"), { code: "STORE_DOWN" });
    const filter = options.filters?.[0];
    return [...docs.entries()]
      .filter(([k]) => k.startsWith(`${collection}/`))
      .map(([k, data]) => ({ id: k.slice(collection.length + 1), data: structuredClone(data) }))
      .filter((row) => !filter || String(row.data[filter.field] ?? "") === String(filter.value))
      .slice(options.offset || 0)
      .slice(0, options.limit || 50);
  },
  commit: async (writes) => {
    for (const write of writes) docs.set(key(write.collection, write.id), { ...(docs.get(key(write.collection, write.id)) || {}), ...write.data });
  },
});

beforeEach(() => { docs = new Map(); broken = false; });

const customer = (id, fields) => docs.set(key("Customers", id), { Phone: PHONE, accountPhone: PHONE, accountCreatedAt: daysAgo(30), ...fields });

describe("تطبيع البريد", () => {
  it("حروف صغيرة وبلا مسافات، وغير البريد = فاضي", () => {
    expect(identityEmail("  M@X.COM ")).toBe("m@x.com");
    expect(identityEmail("not-an-email")).toBe("");
    expect(identityEmail("")).toBe("");
    expect(identityEmail("@x.com")).toBe("");
  });
});

describe("حكم الهوية", () => {
  it("رقم غير متحقق في الجلسة: مفيش طلبات حتى لو البريد مطابق", async () => {
    customer(PHONE, { Email: "m@x.com" });
    const identity = await resolveIdentity({ phone: PHONE, email: "m@x.com", phoneVerified: false, store: store() });
    expect(identity.status).toBe(IDENTITY_STATUS.PHONE_UNVERIFIED);
    expect(identity.showOrders).toBe(false);
  });

  it("متحقق والبريد مطابق للمحفوظ: الطلبات تظهر", async () => {
    customer(PHONE, { Email: "m@x.com" });
    const identity = await resolveIdentity({ phone: PHONE, email: "M@X.com", phoneVerified: true, store: store() });
    expect(identity).toMatchObject({ status: IDENTITY_STATUS.MATCHED, showOrders: true });
  });

  it("رقم معاد تدويره: بريد مختلف عن المحفوظ = عميل جديد بلا طلبات", async () => {
    customer(PHONE, { Email: "old@x.com" });
    const identity = await resolveIdentity({ phone: PHONE, email: "new@x.com", phoneVerified: true, store: store() });
    expect(identity).toMatchObject({ status: IDENTITY_STATUS.EMAIL_MISMATCH, showOrders: false });
  });

  it("مفيش مستند عميل: مفيش حاجة تناقض الرقم المتحقق", async () => {
    const identity = await resolveIdentity({ phone: PHONE, email: "m@x.com", phoneVerified: true, store: store() });
    expect(identity).toMatchObject({ status: IDENTITY_STATUS.MATCHED, showOrders: true });
  });

  it("مستند بلا بريد محفوظ: الرقم المتحقق كافٍ", async () => {
    customer(PHONE, {});
    const identity = await resolveIdentity({ phone: PHONE, email: "m@x.com", phoneVerified: true, store: store() });
    expect(identity).toMatchObject({ status: IDENTITY_STATUS.MATCHED, showOrders: true });
  });

  it("جلسة قديمة بلا بريد: البريد المربوط على ملف الرقم هو المرجع", async () => {
    customer(PHONE, { Email: "m@x.com" });
    docs.set(key(PHONE_PROFILES, PHONE), { ownerEmail: "m@x.com" });
    const identity = await resolveIdentity({ phone: PHONE, email: "", phoneVerified: true, store: store() });
    expect(identity).toMatchObject({ status: IDENTITY_STATUS.MATCHED, showOrders: true, ownerEmail: "m@x.com" });
  });

  it("ملف رقم مربوط ببريد مختلف: عميل جديد", async () => {
    customer(PHONE, { Email: "old@x.com" });
    docs.set(key(PHONE_PROFILES, PHONE), { ownerEmail: "new@x.com" });
    const identity = await resolveIdentity({ phone: PHONE, email: "", phoneVerified: true, store: store() });
    expect(identity.status).toBe(IDENTITY_STATUS.EMAIL_MISMATCH);
  });

  it("تعذّر القراءة = مجهول، مش «جديد» ومش طلبات", async () => {
    broken = true;
    const identity = await resolveIdentity({ phone: PHONE, email: "m@x.com", phoneVerified: true, store: store() });
    expect(identity.status).toBe(IDENTITY_STATUS.UNAVAILABLE);
    expect(identity.showOrders).toBe(false);
  });

  it("مستندان مختلفان في البريد: واحد مطابق كافٍ", async () => {
    customer(PHONE, { Email: "m@x.com" });
    customer("second@x.com", { Email: "other@x.com" });
    const identity = await resolveIdentity({ phone: PHONE, email: "m@x.com", phoneVerified: true, store: store() });
    expect(identity).toMatchObject({ status: IDENTITY_STATUS.MATCHED, showOrders: true });
  });

  it("رقم مختلف على مستند لا يخصّ الرقم: البريد المحفوظ له هو المرجع", async () => {
    docs.set(key("Customers", "someone@x.com"), { Phone: OTHER, accountPhone: OTHER, Email: "someone@x.com" });
    const identity = await resolveIdentity({ phone: PHONE, email: "m@x.com", phoneVerified: true, store: store() });
    expect(identity.status).toBe(IDENTITY_STATUS.MATCHED);
  });
});

describe("تسجيل البريد المربوط", () => {
  it("بيكتب ownerEmail على ملف الرقم وحده", async () => {
    const result = await bindVerifiedIdentity({ phone: PHONE, email: " M@X.com ", store: store() });
    expect(result).toMatchObject({ bound: true, ownerEmail: "m@x.com" });
    expect(docs.get(key(PHONE_PROFILES, PHONE))).toMatchObject({ ownerEmail: "m@x.com" });
  });

  it("فشل الكتابة ما بيرميش: بيرجّع bound=false", async () => {
    broken = true;
    const result = await bindVerifiedIdentity({ phone: PHONE, email: "m@x.com", store: store() });
    expect(result.bound).toBe(false);
  });

  it("رقم غير صالح: مفيش كتابة", async () => {
    const result = await bindVerifiedIdentity({ phone: "123", email: "m@x.com", store: store() });
    expect(result).toMatchObject({ bound: false, reason: "invalid_phone" });
    expect(docs.size).toBe(0);
  });
});
