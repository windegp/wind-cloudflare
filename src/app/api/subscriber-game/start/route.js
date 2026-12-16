import { NextResponse } from "next/server";
import { isSameOrigin, enforceRateLimit } from "@/lib/apiGuards";
import { firestoreAdminGet, firestoreAdminSet } from "@/lib/firestoreAdmin";
import { normalizeGameSettings } from "@/lib/subscriberGame";
import {
  GAME_SESSION_COLLECTION,
  parseFirestoreDocDeep,
} from "@/lib/subscriberGameSession";

export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "no-store, private" };

// بدء جلسة لعب: تُنشأ على السيرفر فقط واللعبة مفعّلة في إعدادات الأدمن،
// وتُستهلك مرة واحدة عند الاشتراك، فلا تُقبل نتيجة مرسلة مباشرة بلا لعب.
// عدّادها الخاص بها (SUBSCRIBER_GAME_START) مش عدّاد CONTACT: شبكات
// الموبايل المصرية بتشارك الـIP بين عملاء كتير، وكان اللعب بيستهلك سقف
// الإرسال نفسه فيمنع العميل من الاشتراك بعده.
export async function POST(request) {
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403, headers: HEADERS });
  }
  const limited = await enforceRateLimit(request, "SUBSCRIBER_GAME_START");
  if (limited) return limited;

  try {
    const settingsDoc = await firestoreAdminGet("settings", "siteSettings");
    const promotions = parseFirestoreDocDeep(settingsDoc)?.promotions;
    const game = normalizeGameSettings(promotions);
    if (!game.enabled) {
      return NextResponse.json({ ok: false, error: "اللعبة غير متاحة حالياً." }, { status: 403, headers: HEADERS });
    }
    const sessionId = crypto.randomUUID();
    await firestoreAdminSet(GAME_SESSION_COLLECTION, sessionId, {
      issuedAt: Date.now(),
      basePercent: game.basePercent,
      missPercent: game.missPercent,
      // سجل السيرفر للجلسة: كل تصويبة تُسجَّل هنا من /api/subscriber-game/shot،
      // والنتيجة المحفوظة للمشترك تُقرأ من score ده مش من رقم المتصفح.
      shots: 0,
      score: 0,
    });
    return NextResponse.json({ ok: true, sessionId }, { headers: HEADERS });
  } catch (error) {
    console.error("[subscriber-game] start failed:", error?.message);
    return NextResponse.json({ ok: false, error: "تعذر بدء اللعبة الآن." }, { status: 502, headers: HEADERS });
  }
}
