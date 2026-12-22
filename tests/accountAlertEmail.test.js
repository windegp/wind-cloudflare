// اختبارات تنبيه الإيميل اليومي: المستلم، المسار الموجود (Resend)،
// التكرار مرة واحدة في اليوم، والفشل الهادئ. الشبكة متزيّفة بالكامل.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/googleServiceAccount", () => ({ getGoogleAccessToken: vi.fn() }));
vi.mock("@/lib/firestoreAdmin", () => ({
  firestoreAdminDelete: vi.fn(async () => {}),
  firestoreAdminGet: vi.fn(async () => null),
  firestoreAdminSet: vi.fn(async () => {}),
}));

import { ADMIN_EMAIL, EMAIL_FROM } from "@/lib/constants";
import {
  OTP_ALERT_RECIPIENT,
  buildOtpDailyAlertEmail,
  sendOtpDailyAlertEmail,
} from "@/lib/accountAlertEmail";

let fetchMock;
let logs;

beforeEach(() => {
  fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ id: "email_123" }) }));
  logs = [
    vi.spyOn(console, "log").mockImplementation(() => {}),
    vi.spyOn(console, "error").mockImplementation(() => {}),
  ];
});

describe("recipient", () => {
  it("uses the admin address already configured in the repo", () => {
    expect(OTP_ALERT_RECIPIENT).toBe(ADMIN_EMAIL);
    expect(OTP_ALERT_RECIPIENT).toBe("windegp@gmail.com");
  });
});

describe("buildOtpDailyAlertEmail", () => {
  it("carries the day, the count, the threshold and the ceiling", () => {
    const mail = buildOtpDailyAlertEmail({ day: "2026-12-21", count: 151, threshold: 150, ceiling: 200 });
    expect(mail.subject).toContain("151");
    expect(mail.subject).toContain("2026-12-21");
    expect(mail.text).toContain("عتبة التنبيه: 150");
    expect(mail.text).toContain("السقف اليومي: 200");
    expect(mail.html).toContain('dir="rtl"');
  });
});

describe("sendOtpDailyAlertEmail", () => {
  it("sends through Resend with the existing sender and an idempotency key for the day", async () => {
    const result = await sendOtpDailyAlertEmail({
      day: "2026-12-21", count: 151, threshold: 150, ceiling: 200,
      env: { RESEND_API_KEY: "test-key" }, fetchImpl: fetchMock,
    });
    expect(result).toEqual({ ok: true, id: "email_123" });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.headers.Authorization).toBe("Bearer test-key");
    expect(init.headers["Idempotency-Key"]).toBe("account-otp-alert-2026-12-21");
    const payload = JSON.parse(init.body);
    expect(payload.from).toBe(EMAIL_FROM);
    expect(payload.to).toBe("windegp@gmail.com");
    expect(payload.subject).toContain("151");
  });

  it("does nothing without a provider key", async () => {
    const result = await sendOtpDailyAlertEmail({ day: "2026-12-21", count: 151, threshold: 150, ceiling: 200, env: {}, fetchImpl: fetchMock });
    expect(result).toEqual({ ok: false, error: "email_not_configured" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fails quietly when the provider rejects or the network throws", async () => {
    const rejected = vi.fn(async () => ({ ok: false, json: async () => ({}) }));
    expect(await sendOtpDailyAlertEmail({
      day: "2026-12-21", count: 151, threshold: 150, ceiling: 200,
      env: { RESEND_API_KEY: "k" }, fetchImpl: rejected,
    })).toEqual({ ok: false, error: "email_rejected" });

    const throwing = vi.fn(async () => { throw new Error("network"); });
    expect(await sendOtpDailyAlertEmail({
      day: "2026-12-21", count: 151, threshold: 150, ceiling: 200,
      env: { RESEND_API_KEY: "k" }, fetchImpl: throwing,
    })).toEqual({ ok: false, error: "email_failed" });
  });

  it("treats a response without an id as unverifiable", async () => {
    const odd = vi.fn(async () => ({ ok: true, json: async () => ({}) }));
    expect(await sendOtpDailyAlertEmail({
      day: "2026-12-21", count: 151, threshold: 150, ceiling: 200,
      env: { RESEND_API_KEY: "k" }, fetchImpl: odd,
    })).toEqual({ ok: false, error: "email_unverifiable" });
  });

  it("never logs the provider key", async () => {
    await sendOtpDailyAlertEmail({
      day: "2026-12-21", count: 151, threshold: 150, ceiling: 200,
      env: { RESEND_API_KEY: "secret-key-value" }, fetchImpl: fetchMock,
    });
    const logged = logs.flatMap((spy) => spy.mock.calls)
      .map((call) => call.map((part) => (typeof part === "string" ? part : JSON.stringify(part))).join(" "))
      .join("\n");
    expect(logged).not.toContain("secret-key-value");
  });
});
