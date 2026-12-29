// الرقم بقى بيانات تواصل مش هوية (قرار ٢٠٢٦-١٢-٢٩): العميل بيغيّره بلا تحقق،
// والقديم بيتشال من العرض، والشيك آوت بيملّى بالجديد. والمقابل: مطابقة الهاتف
// ما تودّيش على مستند مملوك لبريد تاني، والرقم المكتوب ما بيتحسبش مؤكد.
import { describe, expect, it, vi } from "vitest";
import { saveProfile, readProfile } from "@/lib/googleProfile";
import { cleanProfile } from "@/lib/googleProfile";
import {
  ensureCustomerDocument, resolveAccountTarget, documentOwnedByOtherEmail, normalizeAccountPhone,
} from "@/lib/customerAccount";

function memory(seed = {}) {
  const docs = new Map(Object.entries(seed));
  const commits = [];
  return {
    docs, commits,
    get: async (c, id) => (docs.has(`${c}/${id}`) ? { data: docs.get(`${c}/${id}`), version: 1 } : null),
    commit: async (writes) => {
      for (const w of writes) {
        commits.push(w);
        docs.set(`${w.collection}/${w.id}`, { ...(w.merge ? docs.get(`${w.collection}/${w.id}`) : {}), ...w.data });
      }
    },
    query: async (c, { filters }) => [...docs]
      .filter(([k, d]) => k.startsWith(`${c}/`) && filters.every((f) => d?.[f.field] === f.value))
      .map(([k, data]) => ({ id: k.slice(c.length + 1), data })),
  };
}

const session = { sub: "123456", email: "m@x.com", name: "منى" };

describe("الرقم بيانات تواصل", () => {
  it("تغيير الرقم بيستبدل المعروض، وما بيتحسبش مؤكد، وما بيمسح التحقق القديم", async () => {
    const store = memory({
      "GoogleProfiles/123456": { email: "m@x.com", phone: "01055351494" },
      "Customers/m@x.com": { Email: "m@x.com", Phone: "01055351494" },
    });
    await saveProfile(session, cleanProfile({ firstName: "منى", phone: "01099999999" }), { store });

    // المعروض بقى الجديد
    expect((await readProfile(session, { store })).phone).toBe("01099999999");
    // عمود الهوية ما اتغيّرش، والجديد راح خانة «غير مؤكد»
    const card = store.docs.get("Customers/m@x.com");
    expect(card.Phone).toBe("01055351494");
    expect(card.PhoneUnverified).toBe("01099999999");
    // مفيش أي أثر لتحقق: مفيش verifiedPhone ولا تاريخ تحقق جديد
    expect(store.docs.get("GoogleProfiles/123456").verifiedPhone).toBeUndefined();
  });

  it("رقم مطابق للرقم المؤكد بيوصل لعمود الهوية", async () => {
    const store = memory({
      "GoogleProfiles/123456": { email: "m@x.com", phone: "01055351494" },
      "AccountLinks/x": { googleSub: "123456", phone: "01055351494" },
      "Customers/m@x.com": { Email: "m@x.com", Phone: "01055351494" },
    });
    await saveProfile(session, cleanProfile({ firstName: "منى", phone: "+20 105 535 1494" }), { store });
    const card = store.docs.get("Customers/m@x.com");
    expect(card.Phone).toBe("01055351494");
  });
});

describe("مطابقة الهاتف ما تودّيش على بريد تاني", () => {
  it("رقم مسجّل على بريد تاني: مستند منفصل للبريد الجديد، والباقي ما بيتلمسش", async () => {
    const store = memory({
      "Customers/victim@x.com": { Email: "victim@x.com", Phone: "01011112222" },
    });
    const target = await resolveAccountTarget({ phone: "01011112222", email: "new@x.com", store });
    expect(target.status).toBe("new");
    expect(target.id).toBe("new@x.com");
    expect(target.forkedFrom).toEqual(["victim@x.com"]);

    // ولا كتابة على مستند صاحب الرقم
    await ensureCustomerDocument({ email: "new@x.com", phone: "01011112222", profile: { firstName: "حد" }, source: "email_code", store });
    expect(store.docs.get("Customers/victim@x.com")).toEqual({ Email: "victim@x.com", Phone: "01011112222" });
    expect(store.docs.get("Customers/new@x.com")).toMatchObject({ Email: "new@x.com" });
  });

  it("نفس البريد مرتين: مستند واحد", async () => {
    const store = memory();
    await ensureCustomerDocument({ email: "m@x.com", profile: { firstName: "منى" }, source: "email_code", store });
    await ensureCustomerDocument({ email: "m@x.com", profile: { firstName: "منى" }, source: "email_code", store });
    const creates = store.commits.filter((w) => w.collection === "Customers" && w.create);
    expect(creates).toHaveLength(1);
    const target = await resolveAccountTarget({ email: "m@x.com", store });
    expect(target).toMatchObject({ status: "existing", id: "m@x.com" });
  });

  it("مشترك قديم برقمه بلا بريد: الدخول بالبريد ما بيعملش صف تاني", async () => {
    const store = memory({
      "Customers/01011112222": { Phone: "01011112222", data_source: "WIND_Web" },
    });
    const target = await resolveAccountTarget({ phone: "01011112222", email: "same@x.com", store });
    expect(target).toMatchObject({ status: "existing", id: "01011112222" });
    expect(target.forkedFrom).toBeUndefined();
  });

  it("مستند برقمه وبريد تاني: فورك آمن، وبيسجّل الحالة", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const store = memory({
      "Customers/01011112222": { Phone: "01011112222", Email: "other@x.com" },
    });
    const target = await resolveAccountTarget({ phone: "01011112222", email: "mine@x.com", store });
    expect(target).toMatchObject({ status: "new", id: "mine@x.com" });
    expect(log.mock.calls.map((c) => String(c[0])).join(" ")).toContain("account_target_forked");
    log.mockRestore();
  });
});

describe("أدوات القاعدة", () => {
  it("documentOwnedByOtherEmail بيتجاهل الفاضي والمطابق", () => {
    expect(documentOwnedByOtherEmail({ Email: "a@x.com" }, "b@x.com")).toBe(true);
    expect(documentOwnedByOtherEmail({ accountEmail: "a@x.com" }, "A@x.com")).toBe(false);
    expect(documentOwnedByOtherEmail({ Phone: "0101" }, "b@x.com")).toBe(false);
    expect(documentOwnedByOtherEmail({ Email: "a@x.com" }, "")).toBe(false);
  });
  it("تطبيع الرقم زي ما هو", () => {
    expect(normalizeAccountPhone("+20 105 535 1494")).toBe("01055351494");
  });
});
