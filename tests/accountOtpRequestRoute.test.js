// اختبارات مسار طلب الكود: رقم صالح ما يضربش 500، ومافيش توليد ولا إرسال
// لما الحدود ترفض. الانحدار الأصلي كان معرّف عدّاد فيه نقطتين رأسيتين بيرمي
// INVALID_ORDER_DOCUMENT_ID قبل توليد الكود، فالرد كان 500 بجسم فارغ.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  readOtpRecord: vi.fn(),
  writeOtpRecord: vi.fn(),
  deleteExpiredOtps: vi.fn(),
  deleteExpiredSessions: vi.fn(),
  checkRequestAllowed: vi.fn(),
  recordSend: vi.fn(),
  sendWhatsAppAuthTemplate: vi.fn(),
  generateOtpCode: vi.fn(),
  hashOtpCode: vi.fn(),
}));

vi.mock("@/lib/otpStore", () => ({
  readOtpRecord: mocks.readOtpRecord,
  writeOtpRecord: mocks.writeOtpRecord,
  deleteExpiredOtps: mocks.deleteExpiredOtps,
  deleteExpiredSessions: mocks.deleteExpiredSessions,
}));

vi.mock("@/lib/otpLimits", async (importOriginal) => ({
  ...(await importOriginal()),
  checkRequestAllowed: mocks.checkRequestAllowed,
  recordSend: mocks.recordSend,
}));

vi.mock("@/lib/otp", async (importOriginal) => ({
  ...(await importOriginal()),
  generateOtpCode: mocks.generateOtpCode,
  hashOtpCode: mocks.hashOtpCode,
}));

vi.mock("@/lib/whatsappSend", () => ({
  sendWhatsAppAuthTemplate: mocks.sendWhatsAppAuthTemplate,
}));

vi.mock("@/lib/kv-cache", () => ({ getKV: vi.fn(async () => null) }));

import { POST } from "@/app/api/account/otp/request/route";

const PHONE = "01026628476";
const URL_ = "https://www.windeg.com/api/account/otp/request";

function post(body, headers = {}) {
  return POST(new Request(URL_, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://www.windeg.com", ...headers },
    body: JSON.stringify(body),
  }));
}

beforeEach(() => {
  process.env.ACCOUNT_OTP_ENABLED = "true";
  process.env.WHATSAPP_ACCESS_TOKEN = "whatsapp-token-for-tests";
  process.env.OTP_HASH_SECRET = "otp-secret-for-tests";
  for (const fn of Object.values(mocks)) {
    fn.mockReset();
  }
  mocks.readOtpRecord.mockResolvedValue(null);
  mocks.writeOtpRecord.mockResolvedValue(true);
  mocks.deleteExpiredOtps.mockResolvedValue(0);
  mocks.deleteExpiredSessions.mockResolvedValue(0);
  mocks.checkRequestAllowed.mockResolvedValue({ ok: true });
  mocks.recordSend.mockResolvedValue({ dailyCount: 1, alert: false });
  mocks.generateOtpCode.mockReturnValue("123456");
  mocks.hashOtpCode.mockResolvedValue("hashed-code");
  mocks.sendWhatsAppAuthTemplate.mockResolvedValue({ ok: true, providerId: "wamid.TEST" });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/account/otp/request", () => {
  it("is closed when the flag is off", async () => {
    process.env.ACCOUNT_OTP_ENABLED = "false";
    const response = await post({ phone: PHONE });
    expect(response.status).toBe(503);
    expect((await response.json()).error).toBe("accounts_disabled");
    expect(mocks.generateOtpCode).not.toHaveBeenCalled();
    expect(mocks.sendWhatsAppAuthTemplate).not.toHaveBeenCalled();
  });

  it("rejects a cross-origin caller", async () => {
    const response = await post({ phone: PHONE }, { Origin: "https://evil.example" });
    expect(response.status).toBe(403);
    expect(mocks.sendWhatsAppAuthTemplate).not.toHaveBeenCalled();
  });

  it("rejects an invalid phone without generating or sending anything", async () => {
    const response = await post({ phone: "1" });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("invalid_phone");
    expect(mocks.generateOtpCode).not.toHaveBeenCalled();
    expect(mocks.writeOtpRecord).not.toHaveBeenCalled();
    expect(mocks.sendWhatsAppAuthTemplate).not.toHaveBeenCalled();
  });

  // هذا هو الانحدار: رقم صالح كان يوصل لبناء معرّف عدّاد مرفوض من مدقّق
  // serverOrderStore، فيطلع 500 بجسم فارغ قبل أي توليد أو إرسال.
  it("a valid phone never returns 500, and refuses without generating or sending", async () => {
    mocks.checkRequestAllowed.mockResolvedValue({ ok: false, reason: "phone_hourly" });
    const response = await post({ phone: PHONE });
    const body = await response.json();
    expect(response.status).not.toBe(500);
    expect(response.status).toBe(429);
    expect(body).toMatchObject({ success: false, error: "phone_hourly" });
    expect(mocks.generateOtpCode).not.toHaveBeenCalled();
    expect(mocks.writeOtpRecord).not.toHaveBeenCalled();
    expect(mocks.sendWhatsAppAuthTemplate).not.toHaveBeenCalled();
  });

  // العميل بيكتب الرقم أو بيوصله مُسبقًا بصيغة دولية: السيرفر بيطبّعه بنفس
  // القاعدة قبل أي توليد أو إرسال، فما يترفضش رقم صحيح.
  it("accepts the international form and sends to the local number", async () => {
    for (const typed of ["+201055351494", "00201055351494", "201055351494", "010 5535 1494", "010-5535-1494"]) {
      mocks.sendWhatsAppAuthTemplate.mockClear();
      mocks.writeOtpRecord.mockClear();
      const response = await post({ phone: typed });
      expect(response.status, typed).toBe(200);
      expect(mocks.sendWhatsAppAuthTemplate.mock.calls[0][0]).toMatchObject({ to: "01055351494" });
      expect(mocks.writeOtpRecord.mock.calls[0][0]).toBe("01055351494");
    }
  });

  it("still rejects a non-mobile prefix in any form", async () => {
    for (const typed of ["01355351494", "+201355351494", "00201355351494", "0105535149"]) {
      mocks.sendWhatsAppAuthTemplate.mockClear();
      const response = await post({ phone: typed });
      expect(response.status, typed).toBe(400);
      expect(mocks.sendWhatsAppAuthTemplate).not.toHaveBeenCalled();
    }
  });

  it("sends exactly once for a valid phone inside the limits", async () => {
    const response = await post({ phone: PHONE });
    expect(response.status).toBe(200);
    expect(mocks.writeOtpRecord).toHaveBeenCalledTimes(1);
    expect(mocks.sendWhatsAppAuthTemplate).toHaveBeenCalledTimes(1);
    expect(mocks.sendWhatsAppAuthTemplate.mock.calls[0][0]).toMatchObject({ to: PHONE, code: "123456" });
    expect(mocks.recordSend).toHaveBeenCalledTimes(1);
  });

  it("does not send when WhatsApp rejects the template", async () => {
    mocks.sendWhatsAppAuthTemplate.mockResolvedValue({ ok: false, error: "template_rejected", status: 400 });
    const response = await post({ phone: PHONE });
    expect(response.status).toBe(502);
    expect((await response.json()).error).toBe("send_failed");
    expect(mocks.recordSend).not.toHaveBeenCalled();
  });
});
