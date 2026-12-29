import { describe, it, expect, vi } from "vitest";
import {
  normalizeCustomerSource,
  customerSourceLabel,
  customerSourceDisplay,
  effectiveCustomerSource,
  subscriberSignupSource,
} from "@/lib/customerSource";
import { ensureCustomerDocument } from "@/lib/customerAccount";
import { registerNewCustomer } from "@/lib/newCustomerRegistration";
import { buildNewCustomerAdminEmail } from "@/lib/accountMail";
import { signupSourceFromLocation } from "@/app/account/EmailSignIn.jsx";

function memoryStore(seed = {}) {
  const docs = new Map(Object.entries(seed));
  return {
    docs,
    async get(collection, id) {
      const key = `${collection}/${id}`;
      return docs.has(key) ? { id, data: docs.get(key), version: 1 } : null;
    },
    async commit(writes) {
      for (const w of writes) {
        const key = `${w.collection}/${w.id}`;
        if (w.create) {
          if (docs.has(key)) throw new Error("already_exists");
          docs.set(key, w.data);
        } else {
          docs.set(key, { ...(docs.get(key) || {}), ...w.data });
        }
      }
      return { ok: true };
    },
  };
}

describe("مصدر العميل", () => {
  it("القائمة البيضاء ترفض أي قيمة حرة وترجع للافتراضي", () => {
    expect(normalizeCustomerSource("subscriber_game")).toBe("subscriber_game");
    expect(normalizeCustomerSource("game")).toBe("subscriber_game");
    expect(normalizeCustomerSource("portal")).toBe("footer_banner");
    expect(normalizeCustomerSource("<script>")).toBe("account_page");
    expect(normalizeCustomerSource("", "google")).toBe("google");
    expect(customerSourceLabel("footer_banner")).toBe("بانر أسفل الموقع");
    expect(customerSourceLabel("junk")).toBe("غير معروف");
  });

  it("المصدر الفعّال يقرأ الجديد ثم القديم", () => {
    expect(effectiveCustomerSource({ signup_source: "google", subscriber_source: "game" })).toBe("google");
    expect(effectiveCustomerSource({ subscriber_source: "footer" })).toBe("footer_banner");
    expect(effectiveCustomerSource({})).toBe("");
  });

  it("رابط ?source= يتقدم على المحفوظ في الجلسة", () => {
    expect(signupSourceFromLocation("?source=footer_banner", "subscriber_game")).toBe("footer_banner");
    expect(signupSourceFromLocation("", "subscriber_game")).toBe("subscriber_game");
    expect(signupSourceFromLocation("", "")).toBe("account_page");
  });
});

describe("المصدر في مسار الاشتراك", () => {
  it("المستند الجديد بياخد مصدره من المسار", () => {
    expect(subscriberSignupSource({ isNew: true, isGame: true })).toBe("subscriber_game");
    expect(subscriberSignupSource({ isNew: true, isGame: false })).toBe("footer_banner");
  });

  it("المستند القديم ما بيتكتبش عليه مصدر مخترع", () => {
    expect(subscriberSignupSource({ isNew: false, isGame: true })).toBe("");
    expect(subscriberSignupSource({ isNew: false, isGame: false })).toBe("");
  });
});

describe("عرض المصدر في الأدمن", () => {
  it("معروف: شارة باسمه العربي", () => {
    expect(customerSourceDisplay({ signup_source: "checkout_order" })).toEqual({
      known: true, source: "checkout_order", label: "طلب شراء",
    });
  });

  it("قديم بلا مصدر: «غير معروف» مش شارة غلط", () => {
    expect(customerSourceDisplay({ Email: "old@example.com" })).toEqual({
      known: false, source: "", label: "غير معروف",
    });
  });

  it("سجل قديم بمصدر اشتراك بيتقرأ منه بدل ما يفضل مجهول", () => {
    expect(customerSourceDisplay({ subscriber_source: "game" })).toMatchObject({
      known: true, label: "لعبة المشتركين",
    });
  });
});

describe("إنشاء العميل فور التسجيل", () => {
  it("عميل رمز البريد الجديد يتنشئ بمصدره ويصل إشعار واحد فقط", async () => {
    const store = memoryStore();
    const notify = vi.fn(async () => ({ ok: true }));
    const first = await registerNewCustomer({
      email: "New@Example.com", source: "footer_banner", store, notify,
    });
    expect(first).toMatchObject({ ok: true, created: true, source: "footer_banner" });
    expect(store.docs.get("Customers/new@example.com")).toMatchObject({
      Email: "new@example.com",
      signup_source: "footer_banner",
      data_source: "WIND_Web",
    });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0]).toMatchObject({
      email: "new@example.com", source: "footer_banner",
    });

    // دخول متكرر من مكان آخر: لا مستند ثانٍ، لا إشعار ثانٍ، لا استبدال مصدر.
    const again = await registerNewCustomer({
      email: "new@example.com", source: "subscriber_game", store, notify,
    });
    expect(again.created).toBe(false);
    expect(store.docs.size).toBe(1);
    expect(store.docs.get("Customers/new@example.com").signup_source).toBe("footer_banner");
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("مستند قديم بلا مصدر يُملأ مصدره مرة ولا يُستبدل بعدها", async () => {
    const store = memoryStore({
      "Customers/old@example.com": { Email: "old@example.com", "Total Orders": 2 },
    });
    await ensureCustomerDocument({ email: "old@example.com", source: "google", store });
    expect(store.docs.get("Customers/old@example.com").signup_source).toBe("google");
    await ensureCustomerDocument({ email: "old@example.com", source: "checkout_order", store });
    expect(store.docs.get("Customers/old@example.com").signup_source).toBe("google");
    expect(store.docs.get("Customers/old@example.com")["Total Orders"]).toBe(2);
  });

  it("فشل الإشعار لا يفشل التسجيل", async () => {
    const store = memoryStore();
    const notify = vi.fn(async () => { throw new Error("mail_down"); });
    const result = await registerNewCustomer({
      email: "a@b.com", source: "account_page", store, notify,
    });
    expect(result.created).toBe(true);
  });
});

describe("إيميل إشعار الأدمن", () => {
  it("يحمل الاسم والبريد والمصدر بالعربية ويهرب HTML", () => {
    const mail = buildNewCustomerAdminEmail({
      name: "<b>دعاء</b>", email: "doaa@example.com", phone: "01000000000", source: "subscriber_game",
    });
    expect(mail.subject).toContain("عميل جديد");
    expect(mail.text).toContain("المصدر: لعبة المشتركين");
    expect(mail.text).toContain("doaa@example.com");
    expect(mail.html).not.toContain("<b>دعاء</b>");
    expect(mail.html).toContain("&lt;b&gt;");
  });
});
