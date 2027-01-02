// @vitest-environment jsdom
//
// سلوك fbTrack المطلوب بعد التعديل:
//   • البكسل يُطلق فورًا قبل أي await.
//   • fbp وfbc يُقرآن من الكوكيز مباشرة.
//   • لا تُنتظر مكتبة Meta إلا عند نقص فعلي في الكوكيز، وبميزانية واحدة قصيرة.
//   • إن لم تصل القيم في الوقت، يُرسل حدث السيرفر بما توفّر ولا يُلغى.
//   • لا يتغيّر event_id ولا محتوى الحدث ولا عدد ما يُرسل.
import { beforeEach, describe, expect, it, vi } from "vitest";

const FBP = "fb.1.1700000000000.111111111111111111";
const FBC = "fb.1.1700000000000.AQabcdef123";

let beacons;

function setCookie(name, value) {
  document.cookie = `${name}=${value}; path=/`;
}

function clearCookie(name) {
  document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
}

function clearAllCookies() {
  clearCookie("_fbp");
  clearCookie("_fbc");
}

function removeInjectedScripts() {
  document.head.querySelectorAll("script").forEach((script) => script.remove());
}

function injectedBuilderScripts() {
  return document.head.querySelectorAll(
    'script[src*="clientParamBuilder"]'
  ).length;
}

function blobText(blob) {
  if (typeof FileReader === "function") {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(blob);
    });
  }
  if (blob && typeof blob.text === "function") return blob.text();
  return Promise.resolve(String(blob));
}

async function lastPayload() {
  expect(beacons.length).toBeGreaterThan(0);
  return JSON.parse(await blobText(beacons[beacons.length - 1]));
}

let fbTrack;

beforeEach(async () => {
  vi.resetModules();
  clearAllCookies();
  removeInjectedScripts();
  window.history.replaceState({}, "", "/");
  delete window.clientParamBuilder;
  beacons = [];
  window.fbq = vi.fn();
  navigator.sendBeacon = vi.fn((_url, blob) => {
    beacons.push(blob);
    return true;
  });
  ({ fbTrack } = await import("@/lib/fbTrack"));
});

describe("fbTrack: البكسل أولًا", () => {
  it("يُطلق بكسل المتصفح فورًا، قبل أول await", async () => {
    const order = [];
    window.fbq = vi.fn(() => order.push("fbq"));
    navigator.sendBeacon = vi.fn((_url, blob) => {
      order.push("beacon");
      beacons.push(blob);
      return true;
    });

    const pending = fbTrack("PageView", {});

    // قبل أن يتحرّر أي await: البكسل أُطلق، والحدث السيرفري لم يُرسل بعد.
    expect(order).toEqual(["fbq"]);
    expect(beacons).toHaveLength(0);

    await pending;

    expect(order).toEqual(["fbq", "beacon"]);
  });

  it("لا يتأخر البكسل حين تكون مكتبة Meta معلّقة تمامًا", async () => {
    setCookie("_fbp", FBP);
    const started = Date.now();
    let pixelAt = null;
    window.fbq = vi.fn(() => {
      pixelAt = Date.now() - started;
    });

    await fbTrack("ViewContent", { content_ids: ["p-1"] });

    expect(pixelAt).not.toBeNull();
    expect(pixelAt).toBeLessThan(50);
  });
});

describe("fbTrack: قراءة الكوكيز مباشرة", () => {
  it("لا تحمّل المكتبة إطلاقًا حين يكون الكوكيز موجودًا", async () => {
    setCookie("_fbp", FBP);
    setCookie("_fbc", FBC);

    await fbTrack("AddToCart", { value: 100 });

    expect(injectedBuilderScripts()).toBe(0);
    const payload = await lastPayload();
    expect(payload.fbp).toBe(FBP);
    expect(payload.fbc).toBe(FBC);
  });

  it("لا تحمّل المكتبة حين يوجد fbp ولا يوجد fbclid في الرابط", async () => {
    setCookie("_fbp", FBP);

    await fbTrack("Lead", {});

    expect(injectedBuilderScripts()).toBe(0);
    const payload = await lastPayload();
    expect(payload.fbp).toBe(FBP);
    expect(payload.fbc).toBeUndefined();
  });
});

describe("fbTrack: مكتبة Meta عند النقص فقط", () => {
  it("تحمّل المكتبة عند نقص fbp، وترسل بما توفّر عند انتهاء الميزانية", async () => {
    // لا كوكيز، ولا مكتبة: سكربت jsdom لا يُحمّل شيئًا، فالمكتبة تبقى معلّقة.
    const started = Date.now();
    await fbTrack("PageView", {});
    const elapsed = Date.now() - started;

    expect(injectedBuilderScripts()).toBe(1);
    expect(beacons).toHaveLength(1);
    // الميزانية 280ms، والهامش يسمح ببطء البيئة دون أن يقترب من مهلة الـ4 ثوانٍ.
    expect(elapsed).toBeLessThan(900);

    const payload = await lastPayload();
    expect(payload.event_name).toBe("PageView");
    expect(payload.fbp).toBeUndefined();
    expect(payload.fbc).toBeUndefined();
  });

  it("تستخدم قيم المكتبة حين تُرجعها في الوقت", async () => {
    const libraryFbp = "fb.1.1700000000123.222222222222222222";
    const libraryFbc = "fb.1.1700000000123.AQlibrary";
    window.clientParamBuilder = {
      processAndCollectAllParams: async () => ({
        _fbp: libraryFbp,
        _fbc: libraryFbc,
      }),
    };

    await fbTrack("PageView", {});

    const payload = await lastPayload();
    expect(payload.fbp).toBe(libraryFbp);
    expect(payload.fbc).toBe(libraryFbc);
  });

  it("تنتظر fbc عند وجود fbclid، وتتوقف عند الميزانية", async () => {
    setCookie("_fbp", FBP);
    window.history.replaceState({}, "", "/?fbclid=AQtest");

    const started = Date.now();
    await fbTrack("PageView", {});
    const elapsed = Date.now() - started;

    expect(injectedBuilderScripts()).toBe(1);
    expect(beacons).toHaveLength(1);
    expect(elapsed).toBeLessThan(900);
    const payload = await lastPayload();
    expect(payload.fbp).toBe(FBP);
    expect(payload.fbc).toBeUndefined();
  });

  it("تقرأ fbc الذي يكتبه البكسل داخل الميزانية", async () => {
    setCookie("_fbp", FBP);
    window.history.replaceState({}, "", "/?fbclid=AQabcdef123");
    // البكسل يكتب الكوكي بعد 60ms من الإطلاق.
    setTimeout(() => setCookie("_fbc", FBC), 60);

    await fbTrack("PageView", {});

    const payload = await lastPayload();
    expect(payload.fbp).toBe(FBP);
    expect(payload.fbc).toBe(FBC);
  });
});

describe("fbTrack: ما لا يجوز أن يتغيّر", () => {
  it("يحفظ event_id وexternal_id وحقول البيانات (db/ge) في حدث السيرفر", async () => {
    setCookie("_fbp", FBP);
    setCookie("_fbc", FBC);
    localStorage.setItem("wind_external_id", "wind-test-visitor");

    await fbTrack("Purchase", {
      value: 250,
      currency: "EGP",
      order_id: "WIND-12345-AB",
      db: "a".repeat(64),
      ge: "b".repeat(64),
    });

    const payload = await lastPayload();
    expect(payload.event_name).toBe("Purchase");
    expect(payload.value).toBe(250);
    expect(payload.currency).toBe("EGP");
    expect(payload.order_id).toBe("WIND-12345-AB");
    expect(payload.external_id).toBe("wind-test-visitor");
    expect(payload.db).toBe("a".repeat(64));
    expect(payload.ge).toBe("b".repeat(64));
    expect(typeof payload.event_id).toBe("string");
    expect(payload.event_id.length).toBeGreaterThan(0);
    expect(payload.event_source_url).toContain(window.location.origin);
  });

  it("يستخدم نفس event_id في نداء البكسل وفي حدث السيرفر", async () => {
    setCookie("_fbp", FBP);
    setCookie("_fbc", FBC);
    let pixelEventId = null;
    window.fbq = vi.fn((_command, _event, _params, options) => {
      pixelEventId = options?.eventID;
    });

    await fbTrack("InitiateCheckout", { value: 10 });

    const payload = await lastPayload();
    expect(pixelEventId).toBe(payload.event_id);
  });

  it("لا يرسل أكثر من حدث سيرفري واحد لكل نداء", async () => {
    setCookie("_fbp", FBP);
    setCookie("_fbc", FBC);

    await fbTrack("PageView", {});

    expect(navigator.sendBeacon).toHaveBeenCalledTimes(1);
    expect(window.fbq).toHaveBeenCalledTimes(1);
  });
});

describe("fbTrack: الميزانية وقيم اللحظة الأولى", () => {
  it("لا تتجاوز الميزانية 280ms مهما كان فاصل الاستطلاع (مؤقّتات وهمية)", async () => {
    vi.useFakeTimers();
    try {
      // لا كوكيز ولا مكتبة: الانتظار يستمر حتى نهاية الميزانية.
      const pending = fbTrack("PageView", {});
      const settled = vi.fn();
      pending.then(settled);

      // 275ms: لم يُرسل شيء بعد، والوعد لم يُحلّ.
      await vi.advanceTimersByTimeAsync(275);
      expect(beacons).toHaveLength(0);
      expect(settled).not.toHaveBeenCalled();

      // 5ms المتبقية: النوم الأخير يُقصّ على المتبقي (لا 25ms كاملة)، فتنتهي
      // الميزانية عند 280ms بالضبط ويُرسل الحدث بما توفّر.
      await vi.advanceTimersByTimeAsync(5);
      await pending;
      expect(beacons).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }

    const payload = await lastPayload();
    expect(payload.event_name).toBe("PageView");
    expect(payload.fbp).toBeUndefined();
    expect(payload.fbc).toBeUndefined();
  });

  it("تغيير المسار أثناء الانتظار لا يغيّر شرط الانتظار ولا رابط الحدث", async () => {
    // (أ) زيارة بـ fbclid: يجب أن ينتظر fbc، حتى لو اختفى fbclid من الرابط.
    setCookie("_fbp", FBP);
    window.history.replaceState({}, "", "/product?fbclid=AQfirst");
    const capturedUrl = window.location.href;

    vi.useFakeTimers();
    try {
      const pending = fbTrack("ViewContent", { content_ids: ["p-9"] });

      await vi.advanceTimersByTimeAsync(50);
      expect(beacons).toHaveLength(0);

      // أثناء الانتظار ينتقل المستخدم إلى رابط آخر بلا fbclid.
      window.history.replaceState({}, "", "/product?color=red");
      await vi.advanceTimersByTimeAsync(100);

      // لو قُرئ الرابط مرة أخرى لانتهى الانتظار فورًا؛ لكنه استمر حتى الميزانية.
      expect(beacons).toHaveLength(0);

      await vi.advanceTimersByTimeAsync(200);
      await pending;
      expect(beacons).toHaveLength(1);

      // (ب) العكس: زيارة بلا fbclid، ثم يظهر fbclid أثناء الانتظار.
      clearAllCookies();
      setCookie("_fbp", FBP);
      window.history.replaceState({}, "", "/product");

      const pending2 = fbTrack("ViewContent", { content_ids: ["p-10"] });
      await vi.advanceTimersByTimeAsync(0);

      // لا انتظار: fbclid لم يكن موجودًا عند الإطلاق، فيكفي fbp.
      expect(beacons).toHaveLength(2);

      window.history.replaceState({}, "", "/product?fbclid=AQlate");
      await pending2;
      expect(beacons).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }

    const first = JSON.parse(await blobText(beacons[0]));
    expect(first.event_source_url).toBe(capturedUrl);
    expect(first.event_source_url).toContain("fbclid=AQfirst");
    expect(first.fbp).toBe(FBP);

    const second = JSON.parse(await blobText(beacons[1]));
    expect(second.event_source_url).toBe(`${window.location.origin}/product`);
    expect(second.fbc).toBeUndefined();
  });
});

describe("fbTrack: قيم المكتبة المتأخرة", () => {
  it("لا تدخل قيم المكتبة التي تصل بعد انتهاء الميزانية", async () => {
    const lateFbp = "fb.1.1700000000999.999999999999999999";
    const lateFbc = "fb.1.1700000000999.AQlate";
    let resolveLate = null;
    window.clientParamBuilder = {
      processAndCollectAllParams: () =>
        new Promise((resolve) => {
          resolveLate = resolve;
        }),
    };

    vi.useFakeTimers();
    try {
      const pending = fbTrack("PageView", {});

      // الميزانية 280ms: عند 275 لا شيء أُرسل، والمكتبة لم تُرجع شيئًا بعد.
      await vi.advanceTimersByTimeAsync(275);
      expect(beacons).toHaveLength(0);
      expect(resolveLate).not.toBeNull();

      // نتجاوز المهلة زمنيًا (كما يحدث حين تتأخر حلقة الأحداث أو يُحجب المؤقّت)،
      // ثم تصل قيم المكتبة بعد فوات الميزانية.
      vi.setSystemTime(Date.now() + 100);
      resolveLate({ _fbp: lateFbp, _fbc: lateFbc });
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(10);
      await pending;

      expect(beacons).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }

    const payload = JSON.parse(await blobText(beacons[0]));
    expect(payload.event_name).toBe("PageView");
    expect(payload.fbp).toBeUndefined();
    expect(payload.fbc).toBeUndefined();
  });
});

describe("fbTrack: نقرة جديدة مقابل fbc قديم", () => {
  it("لا ينتظر ولا يحمّل المكتبة حين يكون fbc مطابقًا للنقرة", async () => {
    const freshFbc = "fb.1.1700000000000.AQmatch1";
    setCookie("_fbp", FBP);
    setCookie("_fbc", freshFbc);
    window.history.replaceState({}, "", "/product?fbclid=AQmatch1");

    const started = Date.now();
    await fbTrack("ViewContent", {});
    const elapsed = Date.now() - started;

    expect(elapsed).toBeLessThan(100);
    expect(injectedBuilderScripts()).toBe(0);
    const payload = await lastPayload();
    expect(payload.fbc).toBe(freshFbc);
  });

  it("يرسل معرّف النقرة الحالي حين يحمل الكوكي معرّف نقرة سابقة", async () => {
    const oldFbc = "fb.1.1700000000000.AQoldclick";
    const newFbc = "fb.1.1700000099999.AQnewclick";
    setCookie("_fbp", FBP);
    setCookie("_fbc", oldFbc);
    window.history.replaceState({}, "", "/product?fbclid=AQnewclick");
    // البكسل يثبّت الكوكي من النقرة الحالية بعد لحظة قصيرة.
    setTimeout(() => setCookie("_fbc", newFbc), 40);

    await fbTrack("ViewContent", {});

    const payload = await lastPayload();
    expect(payload.fbc).toBe(newFbc);
    expect(payload.fbc).not.toContain("AQoldclick");
  });

  it("يُسقط fbc القديم إذا لم تصل قيمة جديدة داخل الميزانية", async () => {
    setCookie("_fbp", FBP);
    setCookie("_fbc", "fb.1.1700000000000.AQoldclick");
    window.history.replaceState({}, "", "/product?fbclid=AQnewclick");

    await fbTrack("ViewContent", {});

    const payload = await lastPayload();
    expect(payload.fbp).toBe(FBP);
    expect(payload.fbc).toBeUndefined();
  });
});

describe("fbTrack: رابط الجمع ملتقط لا يُقرأ متأخرًا", () => {
  it("تجمع المكتبة للنقرة الأصلية ولو تغيّر الرابط أثناء تحميلها", async () => {
    window.history.replaceState({}, "", "/product?fbclid=AAA");
    const collectedUrls = [];

    const pending = fbTrack("ViewContent", {});

    // المكتبة تُحمّل ببطء: أثناء ذلك ينتقل المسار إلى نقرة أخرى، ثم تصل.
    setTimeout(() => {
      window.history.replaceState({}, "", "/product?fbclid=BBB");
      window.clientParamBuilder = {
        processAndCollectAllParams: async (url) => {
          collectedUrls.push(url);
          const clickId = new URL(url).searchParams.get("fbclid");
          return { _fbp: FBP, _fbc: `fb.1.1700000000000.${clickId}` };
        },
      };
      const script = document.head.querySelector(
        'script[src*="clientParamBuilder"]'
      );
      script.dispatchEvent(new Event("load"));
    }, 30);

    await pending;

    const payload = await lastPayload();
    expect(collectedUrls[0]).toContain("fbclid=AAA");
    expect(payload.fbc).toBe("fb.1.1700000000000.AAA");
    expect(payload.fbc).not.toContain("BBB");
  });
});
