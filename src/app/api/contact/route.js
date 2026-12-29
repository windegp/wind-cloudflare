import { NextResponse } from "next/server";
import { isSameOrigin, enforceRateLimit } from "@/lib/apiGuards";
import { EMAIL_FROM } from "@/lib/constants";
import { firestoreAdminGet, firestoreAdminSet, firestoreAdminSetIfUnchanged } from "@/lib/firestoreAdmin";
import { subscriberSignupSource } from "@/lib/customerSource";
import {
  GAME_SESSION_COLLECTION,
  parseFirestoreDocDeep,
  sessionScore,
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
  // النتيجة المحفوظة تأتي من سجل الجلسة على السيرفر (التصويبات المسجلة عبر
  // /api/subscriber-game/shot)، وgameScore اللي في الطلب لا يُقرأ إطلاقاً.
  let gameScore = null;
  let sessionDoc = null;
  if (isSubscription && result.data.source === "game") {
    sessionDoc = await firestoreAdminGet(GAME_SESSION_COLLECTION, result.data.gameSessionId).catch(() => null);
    const session = parseFirestoreDocDeep(sessionDoc);
    if (!validateGameSession(session).ok) {
      return NextResponse.json(
        { ok: false, error: "انتهت جلسة اللعبة. أعد تحميل الصفحة والعب مرة أخرى." },
        { status: 400, headers: HEADERS }
      );
    }
    gameScore = sessionScore(session);

    // استهلاك الجلسة مرة واحدة بكتابة مشروطة على النسخة اللي قرأناها:
    // طلبان متوازيان بنفس الجلسة (وبإيميلين مختلفين) ما ينجح منهم غير واحد.
    // الحجز بيحصل قبل الكتابة، وبيترجع (usedAt = null) لو الكتابة فشلت تحت،
    // فما تتستهلكش الجلسة من غير ما يتسجل المشترك.
    let claim;
    try {
      claim = await firestoreAdminSetIfUnchanged(
        GAME_SESSION_COLLECTION,
        result.data.gameSessionId,
        { usedAt: Date.now(), email: result.data.email },
        sessionDoc?.updateTime,
      );
    } catch (error) {
      console.error("[contact] game session claim failed:", error?.message);
      return NextResponse.json(
        { ok: false, error: "تعذر إتمام الاشتراك الآن. حاول تاني." },
        { status: 502, headers: HEADERS }
      );
    }
    if (!claim.ok) {
      return NextResponse.json(
        { ok: false, error: "انتهت جلسة اللعبة. أعد تحميل الصفحة والعب مرة أخرى." },
        { status: 400, headers: HEADERS }
      );
    }
  }

  // رسالة الإشعار تعرض النتيجة المسجلة على السيرفر، لا اللي بعتها المتصفح.
  const notifyData = gameScore === null ? result.data : { ...result.data, gameScore };
  const { subject, html } = isSubscription ? buildSubscriptionEmail(notifyData) : buildContactEmail(result.data);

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
          ? { gameScore, gamePlayedAt: new Date().toISOString() }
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
      const customerDocId = result.data.phone || result.data.email;
      const existingCustomer = parseFirestoreDocDeep(
        await firestoreAdminGet("Customers", customerDocId).catch(() => null)
      );
      const newCustomerSource = subscriberSignupSource({ isNew: !existingCustomer, isGame });
      await firestoreAdminSet("Customers", customerDocId, {
        Email: result.data.email,
        ...(result.data.phone ? { Phone: result.data.phone } : {}),
        data_source: "WIND_Web",
        // المصدر بيتكتب للمستند الجديد بس. المستند القديم اللي بلا مصدر يفضل
        // بلا مصدر (بيظهر «غير معروف» في الأدمن) — بياناته ما سجلتش أول مرة
        // جاء منين، فاختراع مصدر له غلط. والمصدر الموجود ما بيتغيّرش.
        ...(newCustomerSource ? { signup_source: newCustomerSource } : {}),
        subscriber_source: keepExisting ? existing.source || "footer" : result.data.source || "footer",
        ...(isGame && !keepExisting ? { gameScore } : {}),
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

  // المشترك ما اتسجلش (خطأ في الكتابة): نرجّع الجلسة غير مستخدمة عشان
  // العميل يقدر يحاول تاني بدل ما الخصم يضيع.
  if (isSubscription && result.data.source === "game" && !saved) {
    await firestoreAdminSet(GAME_SESSION_COLLECTION, result.data.gameSessionId, {
      usedAt: null,
      email: null,
    }).catch((error) => {
      console.error("[contact] game session release failed:", error?.message);
    });
  }

  // The owner is reachable through at least one path (email or saved list), so treat it as success.
  if (!emailed && !saved) {
    return NextResponse.json({ ok: false, error: "تعذر إرسال الرسالة الآن. حاول تاني أو كلمنا على واتساب." }, { status: 502, headers: HEADERS });
  }
  return NextResponse.json(
    { ok: true, ...(gameScore === null ? {} : { gameScore }) },
    { headers: HEADERS }
  );
}
