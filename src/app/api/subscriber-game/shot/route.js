import { NextResponse } from "next/server";
import { isSameOrigin, enforceRateLimit } from "@/lib/apiGuards";
import { firestoreAdminGet, firestoreAdminSetIfUnchanged } from "@/lib/firestoreAdmin";
import { GAME_ATTEMPTS } from "@/lib/subscriberGame";
import {
  GAME_SESSION_COLLECTION,
  GAME_SHOT_MIN_INTERVAL_MS,
  parseFirestoreDocDeep,
  sessionScore,
  sessionShots,
  validateGameSession,
} from "@/lib/subscriberGameSession";
import { isReleaseInBounds, simulateShot } from "@/lib/subscriberGameShot";

export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "no-store, private" };
const BAD_SESSION = "انتهت جلسة اللعبة. أعد تحميل الصفحة والعب مرة أخرى.";

// تسجيل تصويبة لحظة إطلاقها: المتصفح يرسل موضع إطلاق الكرة فقط، والسيرفر
// يعيد حساب المسار (subscriberGameShot) ويقرر سلة أو لا، ويضيفها لسجل
// الجلسة. /api/contact بعدها يقرأ النتيجة من سجل الجلسة ده، فأي رقم
// يرسله المتصفح كنتيجة لا قيمة له.
export async function POST(request) {
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403, headers: HEADERS });
  }
  const limited = await enforceRateLimit(request, "SUBSCRIBER_GAME_SHOT");
  if (limited) return limited;

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false }, { status: 400, headers: HEADERS });
  }

  const sessionId = String(body?.sessionId || "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(sessionId)) {
    return NextResponse.json({ ok: false, error: BAD_SESSION }, { status: 400, headers: HEADERS });
  }
  const index = Math.floor(Number(body?.index));
  if (!Number.isFinite(index) || index < 0 || index >= GAME_ATTEMPTS) {
    return NextResponse.json({ ok: false, error: "ترتيب المحاولات غير صحيح." }, { status: 400, headers: HEADERS });
  }
  const x = Number(body?.x);
  const y = Number(body?.y);
  if (!isReleaseInBounds(x, y)) {
    return NextResponse.json({ ok: false, error: "موضع الإطلاق غير صحيح." }, { status: 400, headers: HEADERS });
  }

  const now = Date.now();
  let doc;
  try {
    doc = await firestoreAdminGet(GAME_SESSION_COLLECTION, sessionId);
  } catch (error) {
    console.error("[subscriber-game] shot read failed:", error?.message);
    return NextResponse.json({ ok: false, error: "تعذر تسجيل المحاولة الآن." }, { status: 502, headers: HEADERS });
  }
  const session = parseFirestoreDocDeep(doc);
  // الحد الأدنى لعمر الجلسة يُطبَّق عند الاشتراك، هنا يكفي أنها موجودة
  // وغير مستخدمة وضمن مدة الصلاحية.
  if (!validateGameSession(session, now, { minAgeMs: 0 }).ok) {
    return NextResponse.json({ ok: false, error: BAD_SESSION }, { status: 400, headers: HEADERS });
  }

  const shots = sessionShots(session);
  if (index !== shots) {
    return NextResponse.json({ ok: false, error: "ترتيب المحاولات غير صحيح." }, { status: 409, headers: HEADERS });
  }
  const lastShotAt = Number(session.lastShotAt) || 0;
  if (lastShotAt && now - lastShotAt < GAME_SHOT_MIN_INTERVAL_MS) {
    return NextResponse.json({ ok: false, error: "المحاولة أسرع من اللعب الطبيعي." }, { status: 429, headers: HEADERS });
  }

  const shot = simulateShot({ x, y });
  const score = sessionScore(session) + (shot.hit ? 1 : 0);

  // كتابة مشروطة على نسخة الجلسة اللي قرأناها: تصويبتان متوازيتان على
  // نفس الترتيب لا تنجح منهما إلا واحدة.
  let claimed;
  try {
    claimed = await firestoreAdminSetIfUnchanged(
      GAME_SESSION_COLLECTION,
      sessionId,
      {
        shots: index + 1,
        score,
        lastShotAt: now,
        [`shot${index + 1}`]: `${x.toFixed(1)},${y.toFixed(1)},${shot.hit ? 1 : 0}`,
      },
      doc?.updateTime,
    );
  } catch (error) {
    console.error("[subscriber-game] shot write failed:", error?.message);
    return NextResponse.json({ ok: false, error: "تعذر تسجيل المحاولة الآن." }, { status: 502, headers: HEADERS });
  }
  if (!claimed.ok) {
    return NextResponse.json({ ok: false, error: "ترتيب المحاولات غير صحيح." }, { status: 409, headers: HEADERS });
  }

  return NextResponse.json({ ok: true, hit: shot.hit, score, shots: index + 1 }, { headers: HEADERS });
}
