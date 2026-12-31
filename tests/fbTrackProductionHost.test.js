// البكسل إنتاجي فقط: windeg.com و www.windeg.com.
// السيرفر: أي هوست تاني (نسخة معاينة، alias، localhost) يُرفض قبل أي إرسال
// لـMeta. المتصفح: سكريبت البكسل في layout.js ما يتحمّلش ولا يتهيّأ على غير
// الهوستين دول. الاختبار بيقرأ السكريبت الفعلي من الملف ويشغّله في sandbox،
// فبيفحص الكود المشحون نفسه مش نسخة منه.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import vm from "node:vm";

vi.mock("@/lib/apiGuards", async (importOriginal) => ({
  ...(await importOriginal()),
  enforceRateLimit: vi.fn(async () => null),
}));
vi.mock("@/lib/accountEventData", async (importOriginal) => ({
  ...(await importOriginal()),
  readAccountEventData: vi.fn(async () => null),
}));

import { POST } from "@/app/api/fb-track/route";

const FB_EVENTS_SRC = "https://connect.facebook.net/en_US/fbevents.js";

function post(hostname) {
  return POST(new Request(`https://${hostname}/api/fb-track`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: `https://${hostname}` },
    body: JSON.stringify({ event_name: "PageView", event_id: "e1" }),
  }));
}

/** يشغّل سكريبت البكسل المسجَّل في layout.js على هوست معيّن. */
function bootPixel(hostname) {
  const source = readFileSync(new URL("../src/app/layout.js", import.meta.url), "utf8");
  const match = /<Script id="fb-pixel-base"[\s\S]*?\{\s*`([\s\S]*?)`\s*\}\s*<\/Script>/.exec(source);
  if (!match) throw new Error("fb-pixel-base snippet not found in layout.js");

  const inserted = [];
  const sandbox = {
    location: { hostname },
    document: {
      createElement: () => ({}),
      getElementsByTagName: () => [{ parentNode: { insertBefore: (element) => inserted.push(element) } }],
    },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(match[1], sandbox);
  return { inserted, fbq: sandbox.fbq };
}

beforeEach(() => {
  process.env.FB_CONVERSIONS_TOKEN = "token-for-tests";
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ events_received: 1 }), { status: 200 })));
});

describe("POST /api/fb-track — هوست الإنتاج فقط", () => {
  it("يرفض نسخة المعاينة قبل أي اتصال بـMeta", async () => {
    const response = await post("windeg.pages.dev");
    expect(response.status).toBe(403);
    expect((await response.json()).error).toBe("host_not_allowed");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("يرفض أي alias للمعاينة", async () => {
    const response = await post("abc123.windeg.pages.dev");
    expect(response.status).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("يرفض localhost", async () => {
    const response = await post("localhost");
    expect(response.status).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("يمرّر طلب windeg.com على المسار الحالي", async () => {
    const response = await post("windeg.com");
    expect(response.status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("يمرّر طلب www.windeg.com على المسار الحالي", async () => {
    const response = await post("www.windeg.com");
    expect(response.status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("سكريبت البكسل في المتصفح — هوست الإنتاج فقط", () => {
  it("يحمّل البكسل ويهيّئه على windeg.com", () => {
    const { inserted, fbq } = bootPixel("windeg.com");
    expect(inserted).toHaveLength(1);
    expect(inserted[0].src).toBe(FB_EVENTS_SRC);
    expect(fbq.queue).toHaveLength(2);
    expect(Array.from(fbq.queue[0])).toEqual(["set", "autoConfig", false, "880930164288645"]);
    expect(Array.from(fbq.queue[1])).toEqual(["init", "880930164288645"]);
  });

  it("يحمّل البكسل على www.windeg.com", () => {
    const { inserted } = bootPixel("www.windeg.com");
    expect(inserted).toHaveLength(1);
  });

  it("ما يحمّلش البكسل على windeg.pages.dev", () => {
    const { inserted, fbq } = bootPixel("windeg.pages.dev");
    expect(inserted).toHaveLength(0);
    expect(fbq).toBeUndefined();
  });

  it("ما يحمّلش البكسل على localhost", () => {
    const { inserted, fbq } = bootPixel("localhost");
    expect(inserted).toHaveLength(0);
    expect(fbq).toBeUndefined();
  });
});
