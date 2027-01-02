// lib/fbTrack.js
//
// دالة موحّدة واحدة لإرسال كل حدث Meta Pixel من نقطة واحدة فقط:
// Dual Fire — تُطلق نفس الحدث عبر Browser Pixel (fbq) و Conversions API
// (عبر /api/fb-track) معاً، بنفس event_id بالضبط، فتُدمَج الاثنتان لدى Meta
// كحدث واحد بأعلى جودة مطابقة ممكنة (EMQ) بدل احتسابهما منفصلَين أو
// الاعتماد على قناة واحدة فقط.
//
// Zaraz أُزيل نهائياً من المشروع (Phase 1) — لا يوجد أي Workaround خاص به هنا.

export function getOrCreateExternalId() {
  if (typeof window === "undefined") return undefined;
  try {
    let id = localStorage.getItem("wind_external_id");
    if (!id) {
      id =
        "wind-" +
        Date.now().toString(36) +
        "-" +
        Math.random().toString(36).slice(2, 10);
      localStorage.setItem("wind_external_id", id);
    }
    return id;
  } catch {
    return undefined;
  }
}

function readCookie(name) {
  if (typeof document === "undefined") return undefined;
  const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return match ? decodeURIComponent(match[1]) : undefined;
}

// ميزانية واحدة لكل انتظار في مسار fbTrack. الكوكيز تُقرأ مباشرة، ولا تُنتظر
// مكتبة Meta إلا إذا كان أحد الكوكيز المطلوبة غائبًا فعلًا، ولا يتجاوز أي
// انتظار هذه الميزانية. وهي أقل بكثير من مهلة تحميل المكتبة (4 ثوانٍ) حتى لا
// يتأخر الحدث معها: إن لم تصل القيم في الوقت، يُرسل الحدث بما توفّر.
const META_COOKIE_BUDGET_MS = 280;
const META_COOKIE_POLL_MS = 25;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readFbclid() {
  try {
    return new URLSearchParams(window.location.search).get("fbclid") || null;
  } catch {
    return null;
  }
}

// صيغة _fbc: fb.<subdomainIndex>.<creationTime>.<fbclid>[.<appendix>]
// معرّف النقرة هو المقطع الرابع (index 3) لا الأخير: المكتبة تضيف appendix بعده.
// والمقارنة حسّاسة لحالة الأحرف، فـ Meta تعامل معرّف النقرة كذلك.
function fbcClickId(fbc) {
  if (typeof fbc !== "string") return null;
  const parts = fbc.split(".");
  return parts.length >= 4 ? parts[3] : null;
}

function fbcMatchesClick(fbc, fbclid) {
  if (!fbclid) return true;
  return fbcClickId(fbc) === fbclid;
}

// لا يُرسل fbc من نقرة سابقة: إن كان معرّف نقرة الرابط الحالي معروفًا وجب أن
// يطابقه fbc، وإلا فهو قديم ويُسقَط بدل إرساله.
function acceptFbc(fbc, fbclid) {
  if (!fbc) return undefined;
  return fbcMatchesClick(fbc, fbclid) ? fbc : undefined;
}

function readMetaCookies() {
  return { fbp: readCookie("_fbp"), fbc: readCookie("_fbc") };
}

// fbp مطلوب دائمًا، وfbc مطلوب حين تحمل الزيارة fbclid، ويجب أن يكون fbc
// منسوبًا إلى تلك النقرة نفسها — لا نقرة سابقة. وfbclid يُمرَّر مأخوذًا مرة
// واحدة من بداية fbTrack، فلا يُقرأ الرابط مرة أخرى داخل الانتظار.
function metaCookiesSatisfied({ fbp, fbc }, fbclid) {
  if (!fbp) return false;
  if (!fbclid) return true;
  return fbcMatchesClick(fbc, fbclid);
}

function generateEventId(eventName) {
  return `${eventName}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

// Meta Conversions API Parameter Builder.
// نجمع القيم مرة لكل دورة جمع، ونعيد الجمع عند ظهور fbclid مختلف.
let metaParamBuilderLoadPromise = null;
let metaParamBuilderCollectionKey = null;
let metaParamBuilderCollectionPromise = null;

function loadMetaParamBuilder() {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.resolve(null);
  }

  if (
    window.clientParamBuilder &&
    typeof window.clientParamBuilder.processAndCollectAllParams === "function"
  ) {
    return Promise.resolve(window.clientParamBuilder);
  }

  if (metaParamBuilderLoadPromise) {
    return metaParamBuilderLoadPromise;
  }

  metaParamBuilderLoadPromise = new Promise((resolve) => {
    let finished = false;
    let timeoutId = null;

    const finish = (builder) => {
      if (finished) return;
      finished = true;

      if (timeoutId) clearTimeout(timeoutId);

      resolve(
        builder &&
          typeof builder.processAndCollectAllParams === "function"
          ? builder
          : null
      );
    };

    const fallbackUrl =
      "https://unpkg.com/meta-capi-param-builder-clientjs@1.3.3/dist/clientParamBuilder.bundle.js";

    const loadScript = (url, isFallback = false) => {
      const script = document.createElement("script");
      script.src = url;
      script.async = true;

      script.onload = () => {
        const builder = window.clientParamBuilder;

        if (
          builder &&
          typeof builder.processAndCollectAllParams === "function"
        ) {
          finish(builder);
        } else if (!isFallback) {
          loadScript(fallbackUrl, true);
        } else {
          finish(null);
        }
      };

      script.onerror = () => {
        if (!isFallback) {
          loadScript(fallbackUrl, true);
        } else {
          finish(null);
        }
      };

      document.head.appendChild(script);
    };

    timeoutId = setTimeout(
      () => finish(window.clientParamBuilder || null),
      4000
    );

    loadScript(
      "https://cdn.jsdelivr.net/npm/meta-capi-param-builder-clientjs@1.3.3/dist/clientParamBuilder.bundle.js"
    );
  });

  return metaParamBuilderLoadPromise;
}

// الرابط يُمرَّر من fbTrack كما التُقط قبل أي await: لا يُقرأ window.location.href
// هنا، حتى لا تُجمع القيم لنقرة ظهرت أثناء تحميل المكتبة فتضيع نقرة الحدث.
async function collectMetaParams(pageUrl) {
  const builder = await loadMetaParamBuilder();

  if (!builder) return null;

  let collectionKey = "__initial__";

  try {
    collectionKey =
      new URL(pageUrl).searchParams.get("fbclid") || "__initial__";
  } catch {
    collectionKey = "__initial__";
  }

  if (
    !metaParamBuilderCollectionPromise ||
    collectionKey !== metaParamBuilderCollectionKey
  ) {
    metaParamBuilderCollectionKey = collectionKey;

    metaParamBuilderCollectionPromise = Promise.resolve()
      .then(() => builder.processAndCollectAllParams(pageUrl))
      .catch((error) => {
        console.warn(
          "[fbTrack] Meta parameter builder failed:",
          error
        );

        metaParamBuilderCollectionPromise = null;
        metaParamBuilderCollectionKey = null;

        return null;
      });
  }

  return metaParamBuilderCollectionPromise;
}

// fbp وfbc يُقرآن من الكوكيز مباشرة، ولا يُنتظر وجودهما إلا ضمن ميزانية واحدة
// قصيرة. لماذا تبقى المكتبة أصلًا: هي الشيء الوحيد الذي يولّد _fbp حين لا
// يكون البكسل قد عمل إطلاقًا (مانع إعلانات)، ويولّد _fbc من fbclid حين لم
// يثبته البكسل بعد. وهذه بالضبط الحالة التي يكون فيها حدث السيرفر هو التغطية
// الوحيدة، فلا يجوز إسقاطها. أما حين تكون الكوكيز موجودة فالمكتبة لا تضيف
// شيئًا: قيمها هي نفس الكوكيز، والبكسل هو من كتبها.
//
// ولذلك لا تُنتظر المكتبة إلا عند نقص فعلي، ولا يُترك انتظارها يعلّق الحدث:
// عند انتهاء الميزانية يُرسل الحدث بما توفّر، وتُترك المكتبة تكمل في الخلفية
// لتكتب الكوكيز، فتفيد الأحداث التالية في نفس الجلسة.
async function resolveMetaCookies(fbclid, pageUrl) {
  const deadline = Date.now() + META_COOKIE_BUDGET_MS;

  // دمج قيمتين مع إسقاط أي fbc لا يخصّ النقرة الحالية.
  const mergeCookies = (base, extra) => ({
    fbp: base.fbp || extra.fbp,
    fbc: acceptFbc(base.fbc, fbclid) || acceptFbc(extra.fbc, fbclid),
  });

  let cookies = readMetaCookies();
  if (metaCookiesSatisfied(cookies, fbclid)) return cookies;

  // المكتبة تعمل في الخلفية، والقراءة من الكوكيز تستمر بالتوازي: قد يكتب
  // البكسل الكوكيز قبل أن تُرجع المكتبة قيمها، وأيّهما سبق يُستخدم.
  // المكتبة قد تُرجع قيمها متأخرة (تأخر حلقة الأحداث، أو مهمة أطول من الميزانية).
  // نسجّل وقت وصولها، ولا نقبلها إلا إذا وصلت داخل الميزانية: قيمة تأتي بعد
  // انتهاء الانتظار لا يجوز أن تدخل حدثًا أُرسل بعده.
  let collected = null;
  let collectedAt = null;
  collectMetaParams(pageUrl)
    .catch(() => null)
    .then((value) => {
      collected = value;
      collectedAt = Date.now();
    });

  // الشرط يُقيَّم قبل النوم، والنوم الأخير يُقصّ على ما تبقّى من الميزانية،
  // حتى لا تتجاوزها الميزانية بفاصل الاستطلاع الثابت. ما لا يمكن منعه هو تأخر
  // حلقة الأحداث نفسه: مهمة واحدة تحجب المؤقّتات أطول من الميزانية تؤخّر
  // الخروج عنها، وهذا خارج سيطرة هذا الملف.
  while (true) {
    if (collected && collectedAt <= deadline) {
      cookies = mergeCookies(cookies, {
        fbp: collected._fbp,
        fbc: collected._fbc,
      });
      if (metaCookiesSatisfied(cookies, fbclid)) return cookies;
    }

    const remaining = deadline - Date.now();
    if (remaining <= 0) break;

    await delay(Math.min(META_COOKIE_POLL_MS, remaining));

    cookies = mergeCookies(cookies, readMetaCookies());
    if (metaCookiesSatisfied(cookies, fbclid)) return cookies;
  }

  if (collected && collectedAt <= deadline) {
    cookies = mergeCookies(cookies, {
      fbp: collected._fbp,
      fbc: collected._fbc,
    });
  }

  // إن لم تصل قيمة جديدة داخل الميزانية، يُسقَط fbc القديم ولا يُرسل.
  return { fbp: cookies.fbp, fbc: acceptFbc(cookies.fbc, fbclid) };
}

// 🔥 قائمة بيضاء صريحة لِما يُسمح بإرساله لـ fbq() كـ Custom Data في المتصفح.
// نتعمّد عدم تمرير كائن data كاملاً كما هو: بعض الأحداث (خصوصاً Purchase)
// تحمل حقول بيانات عميل (email, phone, ...) مخصّصة فقط لـ Conversions API
// من السيرفر (حيث تُشفَّر Hashing قبل إرسالها لـ Meta) — تمرير هذه الحقول
// كما هي إلى fbq() في المتصفح سيُظهرها Plain Text في custom_data وهو
// استخدام غير صحيح وغير آمن. القناة الصحيحة لبيانات العميل في المتصفح هي
// Advanced Matching (خارج نطاق Phase 1 الحالي، موثّق كتحسين مستقبلي).
const BROWSER_EVENT_PARAM_KEYS = [
  "value",
  "currency",
  "content_ids",
  "content_name",
  "content_type",
  "contents",
  "num_items",
  "order_id",
];

function pickBrowserParams(data) {
  const out = {};
  for (const key of BROWSER_EVENT_PARAM_KEYS) {
    if (data[key] !== undefined) out[key] = data[key];
  }
  return out;
}

// ── بكسل فقط، بلا جزء سيرفري ───────────────────────────────────────────
// Purchase بقى ليه مُرسل سيرفري واحد: مهمة الـoutbox (`meta_purchase`).
// استدعاء fbTrack("Purchase") هنا كان بيضيف نسخة CAPI تانية لنفس الطلب،
// وميتا ما بتدمجش سيرفر مع سيرفر — فكل طلب كان بيتحسب مرتين.
//
// الدالة متزامنة عن قصد: fbTrack بيطلق البكسل بعد عدة await، والشيك آوت
// بينتقل لصفحة الشكر بعد الاستدعاء فورًا، فالبكسل كان ممكن يضيع مع التنقل.
// هنا الإطلاق بيحصل قبل أي await، وقبل التنقل.
export function fbPixel(eventName, data = {}, eventId) {
  if (typeof window === "undefined" || typeof window.fbq !== "function") return;
  try {
    window.fbq("track", eventName, pickBrowserParams(data), { eventID: eventId || generateEventId(eventName) });
  } catch (_) {
    // بكسل محجوب (أداة حجب إعلانات) — لا شيء نفعله، والمسار السيرفري مستقل.
  }
}

export async function fbTrack(eventName, data = {}) {
  if (typeof window === "undefined") return;

  // نلتقط قيم اللحظة الأولى قبل أي await: رابط الصفحة، وقيمة fbclid في الرابط
  // إن وُجدت. تغيير المسار أثناء الانتظار (تنقّل داخلي في Next مثلاً) لا يجوز
  // أن يغيّر شرط الانتظار ولا الرابط الذي يُرسل إلى Meta مع هذا الحدث.
  const eventSourceUrl = window.location.href;
  const fbclid = readFbclid();

  const eventId = data.event_id || generateEventId(eventName);
  const externalId = getOrCreateExternalId();

  // ── 1) Browser Pixel — فورًا، وقبل أي await ─────────────────────────────
  // البكسل لا يأخذ أي قيمة من جمع معاملات Meta: يضيف كوكيزه وبيانات المطابقة
  // المتقدّمة بنفسه، وfbq طابور يتحمّل النداء قبل تحميل fbevents.js. إطلاقه
  // هنا يضمن ألّا يتأخر ولا يضيع بسبب بطء أي شيء آخر، بنفس المنطق الذي جعل
  // fbPixel متزامنة من أجل Purchase.
  if (typeof window.fbq === "function") {
    try {
      window.fbq("track", eventName, pickBrowserParams(data), { eventID: eventId });
    } catch (_) {
      // fbq قد يكون معطَّلاً (أداة حجب إعلانات مثلاً) — لا يوقف الجزء
      // السيرفري أدناه؛ الـ CAPI يبقى يعمل بشكل مستقل تماماً.
    }
  }

  // fbp وfbc من الكوكيز مباشرة، وانتظار محدود لا يقع إلا عند نقص فعلي.
  const { fbp, fbc } = await resolveMetaCookies(fbclid, eventSourceUrl);

  // ── 2) Conversions API — نفس event_id بالضبط، بيانات كاملة (بما فيها
  // حقول العميل الخام التي سيُشفّرها السيرفر قبل إرسالها لـ Meta) ──
  const payload = JSON.stringify({
    event_name:       eventName,
    event_id:         eventId,
    event_source_url: eventSourceUrl,
    external_id:      externalId,
    fbp,
    fbc,
    ...data,
  });

  const endpoint = "/api/fb-track";
  const blob = new Blob([payload], { type: "application/json" });

  let beaconQueued = false;
  try {
    beaconQueued = navigator.sendBeacon(endpoint, blob);
  } catch (_) { /* sendBeacon غير متاح */ }

  if (beaconQueued) return;

  // Fallback: fetch بدون keepalive (نادر الحدوث — فقط لو sendBeacon فشل)
  try {
    fetch(endpoint, {
      method:  "POST",
      headers: { "Content-Type": "application/json" },
      body:    payload,
    }).catch(() => {});
  } catch (_) { /* صامت */ }
}
