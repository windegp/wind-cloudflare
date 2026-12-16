import { NextResponse } from "next/server";
import { isSameOrigin, enforceRateLimit } from "@/lib/apiGuards";
import { EMAIL_FROM } from "@/lib/constants";
import { firestoreAdminGet, firestoreAdminSet } from "@/lib/firestoreAdmin";
import {
  GAME_SESSION_COLLECTION,
  parseFirestoreDocDeep,
  validateGameSession,
} from "@/lib/subscriberGameSession";
import { isExistingSubscriber } from "@/lib/subscriberGame";
import {
  buildContactEmail,
  buildSubscriptionEmail,
  validateContactForm,
  validateSubscription,
} from "@/lib/contactForm";

export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "no-store, private" };
// Fixed recipient: the form can never choose where the email goes.
const CONTACT_RECIPIENT = "windegp@gmail.com";

export async function POST(request) {
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403, headers: HEADERS });
  }
  const limited = await enforceRateLimit(request, "CONTACT");
  if (limited) return limited;

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "بيانات غير صحيحة." }, { status: 400, headers: HEADERS });
  }

  // Honeypot: real visitors never see or fill this field. Pretend success, send nothing.
  if (typeof body?.website === "string" && body.website.trim() !== "") {
    return NextResponse.json({ ok: true }, { headers: HEADERS });
  }

  const isSubscription = body?.type === "subscribe";
  const result = isSubscription ? validateSubscription(body) : validateContactForm(body);
  if (!result.ok) {
    return NextResponse.json({ ok: false, error: result.error }, { status: 400, headers: HEADERS });
  }

  // مسجل سابقاً بنفس الإيميل أو رقم التليفون: لا خصم ثانٍ ولا نتيجة
  // جديدة ولا إيميل ولا ليد جديد — ترجع نتيجته الأولى فقط.
  if (isSubscription && result.data.source === "game") {
    const byEmail = parseFirestoreDocDeep(
      await firestoreAdminGet("Subscribers", result.data.email).catch(() => null)
    );
    let existing = isExistingSubscriber(byEmail) ? byEmail : null;
    if (!existing && result.data.phone) {
      const phoneDoc = parseFirestoreDocDeep(
        await firestoreAdminGet("SubscriberGamePhones", result.data.phone).catch(() => null)
      );
      if (phoneDoc?.email) {
        const byPhone = parseFirestoreDocDeep(
          await firestoreAdminGet("Subscribers", phoneDoc.email).catch(() => null)
        );
        if (isExistingSubscriber(byPhone)) existing = byPhone;
      }
    }
    if (existing) {
      return NextResponse.json(
        { ok: true, alreadyRegistered: true, gameScore: existing.gameScore ?? null },
        { headers: HEADERS }
      );
    }
  }

  // التحقق من جلسة اللعبة قبل أي حفظ أو إيميل: نتيجة بلا جلسة سيرفر تُرفض.
  if (isSubscription && result.data.source === "game") {
    const sessionDoc = await firestoreAdminGet(GAME_SESSION_COLLECTION, result.data.gameSessionId).catch(() => null);
    if (!validateGameSession(parseFirestoreDocDeep(sessionDoc)).ok) {
      return NextResponse.json(
        { ok: false, error: "انتهت جلسة اللعبة. أعد تحميل الصفحة والعب مرة أخرى." },
        { status: 400, headers: HEADERS }
      );
    }
  }

  const { subject, html } = isSubscription ? buildSubscriptionEmail(result.data) : buildContactEmail(result.data);

  const sendEmail = async () => {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) return false;
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: EMAIL_FROM,
          to: CONTACT_RECIPIENT,
          reply_to: result.data.email,
          subject,
          html,
        }),
      });
      return res.ok;
    } catch {
      return false;
    }
  };

  // Subscribers are also saved (server-side, doc id = email, so repeats do not duplicate).
  const saveSubscriber = async () => {
    if (!isSubscription) return false;
    try {
      const isGame = result.data.source === "game";
      if (isGame) {
        // استهلاك الجلسة مرة واحدة بعد التحقق منها أعلاه.
        await firestoreAdminSet(GAME_SESSION_COLLECTION, result.data.gameSessionId, {
          usedAt: Date.now(),
          email: result.data.email,
        });
      }
      // مشترك سابق يحتفظ بمصدره ونتيجته الأولى: لا إعادة لعب ترفع النسبة
      // ولا اشتراك لعبة يخفض مشترك فوتر عنده النسبة الكاملة أصلاً.
      const existing = parseFirestoreDocDeep(
        await firestoreAdminGet("Subscribers", result.data.email).catch(() => null)
      );
      const keepExisting = Boolean(existing && (existing.source !== "game" || existing.gameScore !== undefined));
      await firestoreAdminSet("Subscribers", result.data.email, {
        email: result.data.email,
        ...(result.data.phone ? { phone: result.data.phone } : {}),
        ...(isGame && !keepExisting
          ? { gameScore: result.data.gameScore, gamePlayedAt: new Date().toISOString() }
          : {}),
        source: keepExisting ? existing.source || "footer" : result.data.source || "footer",
        status: "active",
        subscribedAt: existing?.subscribedAt || new Date().toISOString(),
      });
      if (isGame && result.data.phone) {
        await firestoreAdminSet("SubscriberGamePhones", result.data.phone, {
          email: result.data.email,
          phone: result.data.phone,
        });
      }
      // كل مشترك (لعبة/فوتر/بوب أب) يظهر في «المشتركين» بقائمة عملاء
      // الأدمن (Customers) بالإيميل والتليفون، بدمج لا يمس عدّادات
      // الطلبات أو الشرائح الموجودة.
      await firestoreAdminSet("Customers", result.data.phone || result.data.email, {
        Email: result.data.email,
        ...(result.data.phone ? { Phone: result.data.phone } : {}),
        data_source: "WIND_Web",
        subscriber_source: keepExisting ? existing.source || "footer" : result.data.source || "footer",
        ...(isGame && !keepExisting ? { gameScore: result.data.gameScore } : {}),
        last_active: new Date().toISOString(),
      }).catch((error) => {
        console.error("[contact] Customers save failed:", error?.message);
      });
      return true;
    } catch (error) {
      console.error("[contact] Subscribers save failed:", error?.message);
      return false;
    }
  };

  const [emailed, saved] = await Promise.all([sendEmail(), saveSubscriber()]);
  // The owner is reachable through at least one path (email or saved list), so treat it as success.
  if (!emailed && !saved) {
    return NextResponse.json({ ok: false, error: "تعذر إرسال الرسالة الآن. حاول تاني أو كلمنا على واتساب." }, { status: 502, headers: HEADERS });
  }
  return NextResponse.json({ ok: true }, { headers: HEADERS });
}
