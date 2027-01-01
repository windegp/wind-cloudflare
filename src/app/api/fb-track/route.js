// app/api/fb-track/route.js
//
// نصف Server-side لأي حدث Meta Pixel — الطرف الآخر لـ Dual Fire (انظر
// lib/fbTrack.js). يُستدعى بنفس event_id الذي يُرسله المتصفح لنفس الحدث،
// فتدمج Meta النسختين معاً بدل احتسابهما كحدثين منفصلين.
//
// Zaraz أُزيل نهائياً من المشروع (Phase 1) — لا يوجد أي Workaround خاص به هنا.

import { normalizePhoneForMetaHash, normalizePlaceForMetaHash, normalizePostalCodeForMetaHash } from "@/lib/metaEventData";
import { isSameOrigin, enforceRateLimit } from "@/lib/apiGuards";
import { readAccountEventData, PROFILE_EVENT_FIELDS } from "@/lib/accountEventData";
import { metaAgeGenderFields } from "@/lib/metaAgeGender";
import { META_GRAPH_API_VERSION } from "@/lib/metaGraphApi";

// Purchase مش في القائمة عن قصد. له مُرسل سيرفري واحد: مهمة الـoutbox
// (`meta_purchase`) اللي بتشتغل من مستند المحاولة. لو سُمح هنا، أي صفحة قديمة
// أو نسخة مخزَّنة في المتصفح تقدر تبعته عبر /api/fb-track، فيبقى للطلب نسختين
// سيرفريتين وميتا ما بتقارنش سيرفر بسيرفر. بكسل المتصفح بتاع Purchase ما
// بيمرّش من هنا أصلًا (fbPixel بينده fbq مباشرة)، فمنعه هنا ما بيأثرش عليه.
const ALLOWED_EVENTS = new Set([
  "PageView", "ViewContent", "AddToCart", "InitiateCheckout", "AddPaymentInfo",
  "Search", "AddToWishlist", "Lead", "CompleteRegistration", "Contact",
]);

const PIXEL_ID = "880930164288645";

// البكسل إنتاجي فقط: أي طلب جاي من هوست غير الإنتاج (windeg.pages.dev أو أي
// alias للنسخة التجريبية أو localhost) يُرفض هنا قبل أي قراءة أو إرسال لـMeta.
// القائمة مقصودة ألا تكون في apiGuards: هناك هوستات المعاينة مسموحة عن قصد
// لمسارات أخرى. نفس الهوستين المفحوصين في src/app/layout.js.
const PRODUCTION_HOSTS = new Set(["windeg.com", "www.windeg.com"]);

function requestHostname(request) {
  try {
    return new URL(request.url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

async function sha256(text) {
  if (!text) return undefined;
  const normalized = String(text).trim().toLowerCase();
  if (!normalized) return undefined;
  const encoder = new TextEncoder();
  const data = encoder.encode(normalized);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

// قراءة قيمة كوكي معينة من الـ Cookie header الخام
function readCookie(cookieHeader, name) {
  if (!cookieHeader) return undefined;
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return match ? decodeURIComponent(match[1]) : undefined;
}

// التحقق من أن قيمة fbc سليمة ولم يتجاوز عمرها 90 يوماً
function isValidMetaFbc(value) {
  if (typeof value !== "string") return false;

  const match = /^fb\.\d+\.(\d+)\.(.+)$/.exec(value);
  if (!match) return false;

  const createdAt = Number(match[1]);
  const now = Date.now();
  const maxAgeMs = 90 * 24 * 60 * 60 * 1000;
  const futureToleranceMs = 5 * 60 * 1000;

  return (
    Number.isSafeInteger(createdAt) &&
    createdAt >= 1_000_000_000_000 &&
    createdAt <= now + futureToleranceMs &&
    now - createdAt <= maxAgeMs
  );
}

export async function POST(request) {
  // الإنتاج فقط — قبل أي قراءة أو تحقق آخر: نسخة معاينة أو localhost
  // ما بتوصلش لـMeta ولا بتستهلك أي شيء هنا.
  if (!PRODUCTION_HOSTS.has(requestHostname(request))) {
    return Response.json({ error: "host_not_allowed" }, { status: 403 });
  }
  // Only our own pages may relay events to the Conversions API.
  if (!isSameOrigin(request)) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }
  const limited = await enforceRateLimit(request, "TRACKING_FB");
  if (limited) return limited;

  try {
    const body = await request.json();
    const {
      event_name,
      event_id,           // لازم يكون فريد لكل حدث (لمنع التكرار/dedup)
      value,
      currency = "EGP",
      content_ids = [],
      contents = [],
      content_name,
      content_type = "product",
      num_items,
      order_id,
      event_source_url,
      external_id,        // معرّف ثابت للزائر (من localStorage)، يحسّن EMQ
      fbp: fbpFromClient,
      fbc: fbcFromClient,
      // بيانات العميل (اختيارية، تُستخدم فقط في Purchase حالياً)
      email,
      phone,
      first_name,
      last_name,
      city,
      state,
      country,
      zip,
    } = body;

    if (!event_name) {
      return Response.json({ error: "event_name مطلوب" }, { status: 400 });
    }
    if (!ALLOWED_EVENTS.has(event_name)) {
      return Response.json({ error: "event_name غير مسموح" }, { status: 400 });
    }

    const cookieHeader = request.headers.get("cookie") || "";

// الحفاظ على سلوك fbp الحالي دون تغيير
const fbp = fbpFromClient || readCookie(cookieHeader, "_fbp");

// قبول fbc من المتصفح أو الكوكي بشرط صلاحية القيمة
const fbcCandidates = [
  fbcFromClient,
  readCookie(cookieHeader, "_fbc"),
];

const fbc = fbcCandidates.find(isValidMetaFbc);

    const clientIp =
      request.headers.get("cf-connecting-ip") ||
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      undefined;
    const userAgent = request.headers.get("user-agent") || undefined;

    // بيانات المسجّل: تُقرأ من ملفه على السيرفر فقط وتكمل الناقص. بيانات الحدث
    // نفسه (بيانات الشحن في Purchase مثلًا) لها الأولوية دائمًا، والزائر بلا
    // جلسة لا تُقرأ له أي قاعدة بيانات، وفشل القراءة لا يمنع إرسال الحدث.
    let account = null;
    try {
      account = await readAccountEventData(request);
    } catch (_) {
      account = null;
    }
    const fields = { email, phone, first_name, last_name, city, state, country, zip };
    if (account?.fields) {
      for (const key of PROFILE_EVENT_FIELDS) {
        const current = fields[key];
        if (current !== undefined && current !== null && String(current).trim() !== "") continue;
        const value = account.fields[key];
        if (value) fields[key] = value;
      }
    }

    // تاريخ الميلاد والجنس: مسجّل فقط، والقيم من ملفه. الشرط كله في
    // metaAgeGenderFields (مفيش سن مُثبت ⇒ مفيش حقلين). الزائر والطلب اليدوي
    // ما بيبعتوش الحقلين دول.
    const ageGender = account ? metaAgeGenderFields({
      birthdate: account.fields?.birthdate,
      gender: account.fields?.gender,
    }) : {};

    const [
      hashedEmail,
      hashedPhone,
      hashedFirstName,
      hashedLastName,
      hashedCity,
      hashedState,
      hashedCountry,
      hashedZip,
      hashedExternalId,
      hashedAccountId,
      hashedDob,
      hashedGender,
    ] =
      await Promise.all([
        sha256(fields.email),
        sha256(normalizePhoneForMetaHash(fields.phone)),
        sha256(fields.first_name),
        sha256(fields.last_name),
        sha256(normalizePlaceForMetaHash(fields.city)),
        sha256(normalizePlaceForMetaHash(fields.state)),
        sha256(fields.country),
        sha256(normalizePostalCodeForMetaHash(fields.zip)),
        sha256(external_id),
        sha256(account?.accountId),
        sha256(ageGender.db),
        sha256(ageGender.ge),
      ]);

    const userData = {};
    if (fbp) userData.fbp = fbp;
    if (fbc) userData.fbc = fbc;
    if (clientIp) userData.client_ip_address = clientIp;
    if (userAgent) userData.client_user_agent = userAgent;
    if (hashedEmail) userData.em = hashedEmail;
    if (hashedPhone) userData.ph = hashedPhone;
    if (hashedFirstName) userData.fn = hashedFirstName;
    if (hashedLastName) userData.ln = hashedLastName;
    if (hashedCity) userData.ct = hashedCity;
    if (hashedState) userData.st = hashedState;
    if (hashedCountry) userData.country = hashedCountry;
    if (hashedZip) userData.zp = hashedZip;
    // db/ge بيتجزّؤا زي أي حقل عميل، وما بيتبعتوش إلا بعد إثبات السن.
    if (hashedDob) userData.db = hashedDob;
    if (hashedGender) userData.ge = hashedGender;
    // معرّف الحساب الثابت مع معرّف المتصفح الحالي، مصفوفةً حين يوجدا معًا.
    if (hashedAccountId && hashedExternalId) userData.external_id = [hashedAccountId, hashedExternalId];
    else if (hashedAccountId) userData.external_id = hashedAccountId;
    else if (hashedExternalId) userData.external_id = hashedExternalId;

    // 🔥 content_ids كـ array حقيقي 100% — هذا هو كل الهدف من هذا الـ route
    const customData = {
      currency,
    };
    if (value !== undefined) customData.value = Number(value);
    if (Array.isArray(content_ids) && content_ids.length > 0) {
      customData.content_ids = content_ids.map(String);
    }
    if (Array.isArray(contents) && contents.length > 0) {
      const normalizedContents = contents.slice(0, 100).flatMap((item) => {
        const id = String(item?.id ?? "").trim();
        const quantity = Number(item?.quantity);
        if (!id || !Number.isFinite(quantity) || quantity <= 0) return [];

        const normalizedItem = { id, quantity };
        const itemPrice = Number(item?.item_price);
        if (Number.isFinite(itemPrice) && itemPrice >= 0) {
          normalizedItem.item_price = itemPrice;
        }
        return [normalizedItem];
      });
      if (normalizedContents.length > 0) customData.contents = normalizedContents;
    }
    if (content_name) customData.content_name = content_name;
    if (content_type) customData.content_type = content_type;
    if (num_items !== undefined) customData.num_items = Number(num_items);
    if (order_id) customData.order_id = String(order_id);

    const eventPayload = {
      data: [
        {
          event_name,
          event_id: event_id || `${event_name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          event_time: Math.floor(Date.now() / 1000),
          action_source: "website",
          event_source_url: event_source_url || "https://windeg.com",
          user_data: userData,
          custom_data: customData,
        },
      ],
    };

    // 🔥 test_event_code لا يعتمد على أي Environment Variable إطلاقاً بعد
    // الآن — لا يوجد أي قيمة مخزَّنة في البيئة يمكن أن تُفعِّل وضع الاختبار
    // بالخطأ في Production. الطريقة الوحيدة لتفعيله: أن يرسل المطوّر الكود
    // الفعلي بشكل صريح ومتعمَّد ضمن جسم الطلب نفسه (نسخه يدوياً من جلسة
    // Test Events الحيّة في Events Manager وقت الاختبار فقط). أي كود إنتاجي
    // في المتجر لا يرسل هذا الحقل إطلاقاً، فيستحيل بنيوياً وصول أي حدث
    // Production مُصنَّف كـ Test Event لدى Meta.
    const debugTestEventCode =
      typeof body?.debug_test_event_code === "string" && body.debug_test_event_code.trim()
        ? body.debug_test_event_code.trim()
        : undefined;
    if (debugTestEventCode) {
      eventPayload.test_event_code = debugTestEventCode;
    }

    const accessToken = process.env.FB_CONVERSIONS_TOKEN;
    if (!accessToken) {
      console.error("[fb-track] FATAL: FB_CONVERSIONS_TOKEN is missing from environment variables");
      return Response.json({ error: "Server misconfiguration" }, { status: 500 });
    }

    const graphUrl = `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${PIXEL_ID}/events?access_token=${accessToken}`;

    // 🔥 محاولة واحدة إضافية فقط عند فشل شبكي أو خطأ 5xx من Meta (أمر خارج
    // سيطرتنا، وغالباً مؤقت). لا إعادة محاولة عند 4xx — هذا رفض حقيقي
    // (بيانات ناقصة/توكن غير صالح/...)، وإعادة الإرسال لن تصلحه، بل قد
    // تُنتج حدثاً مكرراً بلا داعٍ.
    async function postToGraphWithRetry(attempt = 1) {
      let res;
      try {
        res = await fetch(graphUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(eventPayload),
        });
      } catch (networkErr) {
        if (attempt < 2) return postToGraphWithRetry(attempt + 1);
        throw networkErr;
      }
      if (!res.ok && res.status >= 500 && attempt < 2) {
        return postToGraphWithRetry(attempt + 1);
      }
      return res;
    }

    const fbRes = await postToGraphWithRetry();
    const fbData = await fbRes.json();

    console.log(
      "[fb-track]",
      event_name,
      debugTestEventCode ? "(test mode)" : "(production)",
      "→",
      fbRes.status,
      fbData?.events_received !== undefined ? `events_received=${fbData.events_received}` : ""
    );

    if (!fbRes.ok) {
      console.error("[fb-track] ✗ Meta rejected event:", event_name, JSON.stringify(fbData));
      return Response.json(
        { success: false, fbResponse: fbData, status: fbRes.status },
        { status: fbRes.status }
      );
    }

    return Response.json({ success: true, fbResponse: fbData });
  } catch (error) {
    console.error("fb-track route error:", error);
    return Response.json({ error: error.message }, { status: 500 });
  }
}
