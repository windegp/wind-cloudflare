import { serverOrderStore } from "@/lib/serverOrderStore";
import { getCairoDateStr, getCairoTimestamp } from "@/lib/analytics-helpers";
import {
  buildVisitCommit,
  buildVisitorCookie,
  makeVisitorId,
  parseVisitorCookie,
  shouldCountRequest,
} from "@/lib/visitorCount";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const noContent = extraHeaders =>
  new Response(null, { status: 204, headers: { ...NO_STORE, ...extraHeaders } });

/**
 * Visit beacon — POST from the storefront, once per document load.
 *
 * The visitor counter used to be written by the browser itself (public
 * Firebase config), per tab, with no bot filtering. This route is the only
 * writer now: bot filter + first-party cookie dedupe + one atomic Firestore
 * commit (event doc with "must not exist" precondition + counter increments),
 * so a visit is counted exactly once per visitor per Cairo day.
 *
 * Responses are always 204; a beacon must never surface errors to visitors.
 */
export async function POST(request) {
  const headers = request.headers;

  if (!shouldCountRequest(headers).count) return noContent();

  const dateKey = getCairoDateStr(new Date());
  const existing = parseVisitorCookie(headers.get("cookie"));
  if (existing && existing.countedOn === dateKey) return noContent();

  let body = {};
  try {
    body = await request.json();
  } catch (_) {}

  const vid = existing ? existing.vid : makeVisitorId();

  // Country/city come from Cloudflare's edge — not readable from the browser.
  let country = "";
  let city = "";
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    const ctx = await getCloudflareContext({ async: true });
    country = typeof ctx?.cf?.country === "string" ? ctx.cf.country : "";
    city = typeof ctx?.cf?.city === "string" ? ctx.cf.city : "";
  } catch (_) {}

  const eventFields = {
    sessionId: vid,
    date: dateKey,
    visitedAt: getCairoTimestamp(),
    country,
    city,
    device: body.device === "Mobile" || body.device === "Desktop" ? body.device : "",
    userAgent: String(headers.get("user-agent") || "").slice(0, 500),
    referrer: typeof body.referrer === "string" ? body.referrer.slice(0, 500) : "",
    returning: Boolean(existing),
    page:
      typeof body.page === "string" && body.page.startsWith("/")
        ? body.page.slice(0, 200)
        : "/",
  };

  const setCookie = { "Set-Cookie": buildVisitorCookie(vid, dateKey) };
  try {
    await serverOrderStore.commit(buildVisitCommit({ vid, dateKey, eventFields, returning: Boolean(existing) }));
    return noContent(setCookie);
  } catch (error) {
    if (error?.code === "ORDER_WRITE_CONFLICT") {
      // visitor_events/{vid}_{date} already exists — already counted today.
      // Still set the cookie so later page loads skip without hitting Firestore.
      return noContent(setCookie);
    }
    // Transient failure: no cookie, so the next page load retries the count.
    console.warn("[track/visit] counter write failed:", error?.code || error?.message);
    return noContent();
  }
}
