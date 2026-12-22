// اختبارات الحدود: 3 محاولات، 60 ثانية، سقوف الساعة واليوم.
// بمخزن وهمي بنفس عقد serverOrderStore (get/commit/query).
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/googleServiceAccount", () => ({ getGoogleAccessToken: vi.fn() }));
vi.mock("@/lib/firestoreAdmin", () => ({
  firestoreAdminDelete: vi.fn(async () => {}),
  firestoreAdminGet: vi.fn(async () => null),
  firestoreAdminSet: vi.fn(async () => {}),
}));

import {
  OTP_LIMITS,
  checkRequestAllowed,
  recordSend,
  attemptsRemaining,
  isLockedOut,
  phoneCounterId,
  ipCounterId,
  dayCounterId,
  dailyCeiling,
  COUNTER_COLLECTION,
} from "@/lib/otpLimits";
import { encodeCommitWrites } from "@/lib/serverOrderStore";

let docs;
let store;

function makeStore() {
  const map = new Map();
  return {
    map,
    async get(collection, id) {
      const row = map.get(`${collection}/${id}`);
      return row ? { data: structuredClone(row.data), version: row.version } : null;
    },
    async commit(writes) {
      for (const write of writes) {
        const key = `${write.collection}/${write.id}`;
        const existing = map.get(key);
        if (write.transform) {
          const current = existing ? structuredClone(existing.data) : {};
          for (const t of write.transform) {
            current[t.fieldPath] = Number(current[t.fieldPath] || 0) + t.increment;
          }
          map.set(key, { data: current, version: `v${map.size + 1}` });
          continue;
        }
        if (write.create && existing) throw Object.assign(new Error("conflict"), { code: "ORDER_WRITE_CONFLICT" });
        if (write.version && existing?.version !== write.version) throw Object.assign(new Error("conflict"), { code: "ORDER_WRITE_CONFLICT" });
        map.set(key, {
          data: write.merge && existing ? { ...existing.data, ...structuredClone(write.data) } : structuredClone(write.data),
          version: `v${map.size + 1}`,
        });
      }
    },
    async query() {
      return [];
    },
  };
}

const PHONE = "01026628476";
const IP = "1.2.3.4";
const NOW = Date.parse("2026-12-21T12:00:00Z");

beforeEach(() => {
  store = makeStore();
  docs = store.map;
});

describe("checkRequestAllowed", () => {
  it("allows the first request", async () => {
    expect(await checkRequestAllowed({ phone: PHONE, ip: IP, now: NOW, store })).toEqual({ ok: true });
  });

  it("blocks a resend within 60 seconds and says how long to wait", async () => {
    const result = await checkRequestAllowed({
      phone: PHONE, ip: IP, lastSentAt: NOW - 20_000, now: NOW, store,
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("resend_wait");
    expect(result.retryAfterSeconds).toBe(40);
  });

  it("allows a resend exactly at 60 seconds", async () => {
    const result = await checkRequestAllowed({
      phone: PHONE, ip: IP, lastSentAt: NOW - 60_000, now: NOW, store,
    });
    expect(result.ok).toBe(true);
  });

  it("blocks the sixth request for one phone in the same hour", async () => {
    const id = phoneCounterId(PHONE, NOW);
    docs.set(`WindAccountOtpCounters/${id}`, { data: { count: OTP_LIMITS.PHONE_PER_HOUR }, version: "v1" });
    const result = await checkRequestAllowed({ phone: PHONE, ip: IP, now: NOW, store });
    expect(result).toMatchObject({ ok: false, reason: "phone_hourly" });
  });

  it("blocks the eleventh request from one IP in the same hour", async () => {
    docs.set(`${COUNTER_COLLECTION}/${ipCounterId(IP, NOW)}`, { data: { count: OTP_LIMITS.IP_PER_HOUR }, version: "v1" });
    const result = await checkRequestAllowed({ phone: PHONE, ip: IP, now: NOW, store });
    expect(result).toMatchObject({ ok: false, reason: "ip_hourly" });
  });

  it("blocks once the daily ceiling is reached and honours the env override", async () => {
    const id = dayCounterId(NOW);
    docs.set(`WindAccountOtpCounters/${id}`, { data: { count: 5 }, version: "v1" });
    expect(await checkRequestAllowed({ phone: PHONE, ip: IP, now: NOW, store, env: { ACCOUNT_OTP_DAILY_CEILING: "5" } }))
      .toMatchObject({ ok: false, reason: "daily_ceiling" });
    expect(await checkRequestAllowed({ phone: PHONE, ip: IP, now: NOW, store, env: { ACCOUNT_OTP_DAILY_CEILING: "6" } }))
      .toEqual({ ok: true });
  });

  // انحدار: المخزن الوهمي فوق بيتخطّى مدقّق serverOrderStore، فمعرّف فيه
  // نقطتين رأسيتين عدّى الاختبارات وضرب 500 في الإنتاج. هنا بنمرّر المعرّفات
  // الحقيقية على المدقّق الحقيقي عبر encodeCommitWrites.
  it("generated counter ids pass the real document-id validator", () => {
    const ids = [
      phoneCounterId(PHONE, NOW),
      ipCounterId(IP, NOW),
      ipCounterId("2001:db8::1", NOW),
      ipCounterId("::ffff:10.0.0.1", NOW),
      dayCounterId(NOW),
    ];
    for (const id of ids) {
      expect(id).toMatch(/^[A-Za-z0-9_.@+-]{1,200}$/);
      expect(() => encodeCommitWrites([{
        collection: COUNTER_COLLECTION,
        id,
        transform: [{ fieldPath: "count", increment: 1 }],
      }])).not.toThrow();
    }
  });
});

describe("recordSend", () => {
  it("increments phone, IP and day counters", async () => {
    const first = await recordSend({ phone: PHONE, ip: IP, now: NOW, store });
    expect(first.dailyCount).toBe(1);
    const second = await recordSend({ phone: PHONE, ip: IP, now: NOW, store });
    expect(second.dailyCount).toBe(2);
    const phoneId = phoneCounterId(PHONE, NOW);
    expect(docs.get(`WindAccountOtpCounters/${phoneId}`).data.count).toBe(2);
  });

  it("raises the alert once when the threshold is crossed and mails once", async () => {
    const id = dayCounterId(NOW);
    docs.set(`WindAccountOtpCounters/${id}`, {
      data: { count: OTP_LIMITS.DAILY_ALERT_THRESHOLD - 1 }, version: "v1",
    });
    const sendAlert = vi.fn(async () => ({ ok: true, id: "email_1" }));
    const first = await recordSend({ phone: PHONE, ip: IP, now: NOW, store, sendAlert });
    expect(first.alert).toBe(true);
    const second = await recordSend({ phone: PHONE, ip: IP, now: NOW, store, sendAlert });
    expect(second.alert).toBe(false);
    expect(sendAlert).toHaveBeenCalledTimes(1);
    expect(sendAlert.mock.calls[0][0]).toMatchObject({
      day: "2026-12-21",
      count: OTP_LIMITS.DAILY_ALERT_THRESHOLD,
      threshold: OTP_LIMITS.DAILY_ALERT_THRESHOLD,
    });
  });

  it("keeps sending when the alert mail fails", async () => {
    const id = dayCounterId(NOW);
    docs.set(`WindAccountOtpCounters/${id}`, {
      data: { count: OTP_LIMITS.DAILY_ALERT_THRESHOLD - 1 }, version: "v1",
    });
    const sendAlert = vi.fn(async () => { throw new Error("mail down"); });
    const result = await recordSend({ phone: PHONE, ip: IP, now: NOW, store, sendAlert });
    expect(result).toMatchObject({ alert: true, dailyCount: OTP_LIMITS.DAILY_ALERT_THRESHOLD });
  });
});

describe("attempt helpers", () => {
  it("allows three attempts then locks", () => {
    expect(attemptsRemaining(0)).toBe(3);
    expect(attemptsRemaining(2)).toBe(1);
    expect(attemptsRemaining(3)).toBe(0);
    expect(isLockedOut(3)).toBe(true);
    expect(isLockedOut(2)).toBe(false);
  });
});

describe("dailyCeiling", () => {
  it("falls back to the default for junk values", () => {
    expect(dailyCeiling({})).toBe(OTP_LIMITS.DAILY_SEND_CEILING);
    expect(dailyCeiling({ ACCOUNT_OTP_DAILY_CEILING: "abc" })).toBe(OTP_LIMITS.DAILY_SEND_CEILING);
    expect(dailyCeiling({ ACCOUNT_OTP_DAILY_CEILING: "0" })).toBe(OTP_LIMITS.DAILY_SEND_CEILING);
    expect(dailyCeiling({ ACCOUNT_OTP_DAILY_CEILING: "50" })).toBe(50);
  });
});
