export const dynamic = "force-dynamic";

const round1 = n => (Number.isFinite(n) ? Math.round(n * 10) / 10 : null);

/**
 * Approximate location of the caller, from Cloudflare's edge (not readable
 * from the browser). Read-only, no database access, nothing stored here.
 * Coordinates are rounded to 0.1 degree (about 11 km): city-level, not a
 * street address. LiveTracker attaches the result to the visitor's live
 * session so the admin Live View can place it on the globe.
 */
export async function GET() {
  let country = "";
  let city = "";
  let lat = null;
  let lon = null;
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    const ctx = await getCloudflareContext({ async: true });
    const cf = ctx?.cf || {};
    country = typeof cf.country === "string" ? cf.country.slice(0, 2).toUpperCase() : "";
    city = typeof cf.city === "string" ? cf.city.slice(0, 80) : "";
    lat = round1(parseFloat(cf.latitude));
    lon = round1(parseFloat(cf.longitude));
  } catch (_) {}
  return Response.json(
    { country, city, lat, lon },
    { headers: { "Cache-Control": "no-store" } },
  );
}
