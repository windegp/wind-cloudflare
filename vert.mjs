import { chromium } from "playwright-core";
import fs from "fs";
const X = -17.6984;
const variants = [
  { key: "E", tag: "قبل", y: 10.3 },
  { key: "F", tag: "بعد", y: 14.4078 },
];
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox","--disable-dev-shm-usage","--disable-gpu"] });
const ctx = await browser.newContext({ viewport: { width: 320, height: 900 }, deviceScaleFactor: 8 });
const page = await ctx.newPage();
await page.addInitScript(() => { try { sessionStorage.setItem("wind-subscriber-game-shown", "1"); } catch (_) {} });
await page.goto("http://localhost:3109/", { waitUntil: "load" });
await page.waitForTimeout(4000);
const geo = await page.evaluate(() => {
  const nav = document.querySelector("nav");
  const r = document.querySelector("nav img").getBoundingClientRect();
  const n = nav.getBoundingClientRect();
  return { top: r.top, left: r.left, width: r.width, height: r.height, cw: document.documentElement.clientWidth,
           navTop: n.top, navH: n.height, barCentre: n.top + n.height / 2 };
});
const clip = { x: 90, y: Math.round(geo.top - 14), width: 140, height: 52 };
async function shoot(v) {
  await page.evaluate(({ x, y }) => { const i = document.querySelector("nav img"); i.style.transition = "none"; i.style.transform = "translate(" + x + "%, " + y + "%)"; void i.offsetWidth; }, { x: X, y: v.y });
  await page.waitForTimeout(700);
  await page.screenshot({ clip });
  await page.waitForTimeout(400);
  const buf = await page.screenshot({ clip });
  const m = await page.evaluate(() => {
    const r = document.querySelector("nav img").getBoundingClientRect();
    const n = document.querySelector("nav").getBoundingClientRect();
    return { top: +r.top.toFixed(2), bottom: +r.bottom.toFixed(2), centre: +((r.top + r.bottom) / 2).toFixed(2), h: +r.height.toFixed(2), barCentre: +((n.top + n.bottom) / 2).toFixed(2), matrix: getComputedStyle(document.querySelector("nav img")).transform };
  });
  return { buf, ...m };
}
await shoot(variants[0]);
const out = [];
for (const v of variants) { const r = await shoot(v); out.push({ ...v, ...r }); console.log(v.key, JSON.stringify({ top: r.top, bottom: r.bottom, centre: r.centre, barCentre: r.barCentre, matrix: r.matrix })); }
const IMG_H = 416, LAB_H = 104, W = 1120, LINE_Y = (geo.barCentre - clip.y) * 8, TOP_H = 52;
const H = TOP_H + out.length * (LAB_H + IMG_H);
const html = `<!doctype html><html dir="rtl"><head><meta charset="utf-8"><style>
*{margin:0;padding:0;box-sizing:border-box}
body{background:#fff;font-family:"Noto Naskh Arabic","Noto Sans Arabic",system-ui,sans-serif;width:${W}px}
.wrap{position:relative;width:${W}px}
.top{height:${TOP_H}px;display:flex;align-items:center;justify-content:center;font-size:21px;font-weight:800;color:#1f6feb}
.row{border-top:1px solid #e6e6e6;position:relative}
.lab{height:${LAB_H}px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px}
.l1{display:flex;align-items:center;gap:14px;font-size:28px;font-weight:800;color:#111}
.key{display:inline-flex;align-items:center;justify-content:center;width:46px;height:46px;border-radius:50%;background:#111;color:#fff;font-size:24px;font-weight:900}
.num{font-size:23px;font-weight:800;color:#111;direction:ltr;unicode-bidi:isolate;font-family:ui-monospace,monospace}
.note{font-size:17px;font-weight:600;color:#8a8a8a;direction:ltr;unicode-bidi:isolate}
img{display:block;width:${W}px;height:${IMG_H}px}
.hline{position:absolute;left:0;right:0;height:2px;background:#1f6feb;z-index:5}
</style></head><body><div class="wrap">
<div class="top">الخط الأفقي = منتصف ارتفاع النافبار (${geo.barCentre.toFixed(1)} px) — نفس المرجع على القصّتين</div>
${out.map((r, i) => `<div class="row"><div class="lab"><div class="l1"><span class="key">${r.key}</span><span>${r.tag}</span><span class="num">translate-y ${r.y}%</span></div><div class="note">ink box top ${r.top.toFixed(2)} / bottom ${r.bottom.toFixed(2)} / centre ${r.centre.toFixed(2)}  ·  bar centre ${r.barCentre.toFixed(2)}  ·  Δ ${(r.centre - r.barCentre).toFixed(2)}</div></div><div class="hline" style="top:${LAB_H + LINE_Y}px"></div><img src="data:image/png;base64,${r.buf.toString("base64")}"></div>`).join("")}
</div></body></html>`;
const p2 = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
await p2.setContent(html, { waitUntil: "load" });
await p2.evaluate(() => Promise.all([...document.images].map(i => i.decode().catch(() => {}))));
await p2.waitForTimeout(900);
await p2.screenshot({ path: "/downloads/logo-vertical-EF-320-8x.png", fullPage: true });
console.log("png", W, H, "lineY", LINE_Y, "clip", JSON.stringify(clip), "barCentre", geo.barCentre.toFixed(2));
await browser.close();
