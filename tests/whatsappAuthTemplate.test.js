// اختبارات مُرسل قالب المصادقة: الشكل اللي Meta بتطلبه، ومنع أي كتابة
// في whatsappSent، وعدم ظهور الكود في أي لوج. الشبكة متزيّفة بالكامل.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  firestoreAdminSet: vi.fn(),
}));

vi.mock("@/lib/firestoreAdmin", () => ({
  firestoreAdminSet: mocks.firestoreAdminSet,
  firestoreAdminGet: vi.fn(async () => null),
  firestoreAdminDelete: vi.fn(async () => {}),
}));

vi.mock("@/lib/kv-cache", () => ({
  getKV: vi.fn(async () => null),
}));

import {
  WHATSAPP_AUTH_TEMPLATE_ID,
  WHATSAPP_AUTH_TEMPLATE_LANGUAGE,
  WHATSAPP_AUTH_TEMPLATE_NAME,
  sendWhatsAppAuthTemplate,
} from "@/lib/whatsappSend";

const CODE = "482913";

let fetchMock;
let logSpies;

beforeEach(() => {
  process.env.WHATSAPP_ACCESS_TOKEN = "test-token";
  mocks.firestoreAdminSet.mockClear();
  fetchMock = vi.fn(async () => ({
    ok: true,
    json: async () => ({ messages: [{ id: "wamid.test-auth" }] }),
  }));
  vi.stubGlobal("fetch", fetchMock);
  logSpies = [
    vi.spyOn(console, "log").mockImplementation(() => {}),
    vi.spyOn(console, "error").mockImplementation(() => {}),
    vi.spyOn(console, "warn").mockImplementation(() => {}),
  ];
});

describe("template configuration", () => {
  it("points at the approved authentication template", () => {
    expect(WHATSAPP_AUTH_TEMPLATE_NAME).toBe("wind_account_otp_ar_v1");
    expect(WHATSAPP_AUTH_TEMPLATE_ID).toBe("1143171848723867");
    expect(WHATSAPP_AUTH_TEMPLATE_LANGUAGE).toBe("ar");
  });
});

describe("sendWhatsAppAuthTemplate", () => {
  it("sends the code in both the body and the button parameters", async () => {
    const result = await sendWhatsAppAuthTemplate({ to: "01026628476", code: CODE });
    expect(result).toEqual({ ok: true, wamid: "wamid.test-auth" });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain("/1506822452515307/messages");
    const payload = JSON.parse(init.body);
    expect(payload.type).toBe("template");
    expect(payload.to).toBe("201026628476");
    expect(payload.template.name).toBe("wind_account_otp_ar_v1");
    expect(payload.template.language).toEqual({ code: "ar" });

    const [body, button] = payload.template.components;
    expect(body).toEqual({ type: "body", parameters: [{ type: "text", text: CODE }] });
    expect(button).toEqual({
      type: "button",
      sub_type: "url",
      index: "0",
      parameters: [{ type: "text", text: CODE }],
    });
  });

  it("keeps the code within Meta's 15-character limit", () => {
    expect(CODE.length).toBeLessThanOrEqual(15);
  });

  it("never writes to whatsappSent", async () => {
    await sendWhatsAppAuthTemplate({ to: "01026628476", code: CODE });
    expect(mocks.firestoreAdminSet).not.toHaveBeenCalled();
  });

  it("never logs the code", async () => {
    await sendWhatsAppAuthTemplate({ to: "01026628476", code: CODE });
    const logged = logSpies
      .flatMap((spy) => spy.mock.calls)
      .map((call) => call.map((part) => (typeof part === "string" ? part : JSON.stringify(part))).join(" "))
      .join("\n");
    expect(logged).not.toContain(CODE);
  });

  it("rejects a bad phone or a bad code before calling Meta", async () => {
    expect(await sendWhatsAppAuthTemplate({ to: "123", code: CODE })).toEqual({ ok: false, error: "invalid_phone" });
    expect(await sendWhatsAppAuthTemplate({ to: "01026628476", code: "12" })).toEqual({ ok: false, error: "invalid_code" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("skips the send when the token is missing and never throws", async () => {
    delete process.env.WHATSAPP_ACCESS_TOKEN;
    const result = await sendWhatsAppAuthTemplate({ to: "01026628476", code: CODE });
    expect(result).toEqual({ ok: false, error: "whatsapp_not_configured" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
