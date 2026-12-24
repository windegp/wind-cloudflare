import { chromium } from "playwright-core";
import fs from "fs";
const SHIFTS = [
  { n: "١", pct: -8.8492,   key: "1" },
  { n: "٢", pct: -12.0,     key: "2" },
  { n: "٣", pct: -14.5,     key: "3" },
  { n: "٤", pct: -17.6984,  key: "4" },
  { n: "٥", pct: -21.0,     key: "5" },
];
const CF = 61.9825/136, BC = 68/136;
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox","--disable-dev-shm-usage","--disable-gpu"] });
const ctx = await browser.newContext({ viewport: { width: 320, height: 900 }, deviceScaleFactor: 8 });
const page = await ctx.newPage();
await page.addInitScript(() => { try { sessionStorage.setItem("wind-subscriber-game-shown", "1"); } catch (_) {} });
await page.goto("http://localhost:3109/", { waitUntil: "load" });
await page.waitForTimeout(4000);
const geo = await page.evaluate(() => { const r = document.querySelector("nav img").getBoundingClientRect(); return {top:r.top,left:r.left,width:r.width,height:r.height,cw:document.documentElement.clientWidth}; });
const clip = { x: 90, y: Math.round(geo.top-12), width: 140, height: Math.round(geo.height+24) };
async function shoot(s) {
  await page.evaluate((v) => { const i = document.querySelector("nav img"); i.style.transition="none"; i.style.transform = "translate(" + v + "%, 10.3%)"; void i.offsetWidth; }, s);
  await page.waitForTimeout(700);
  await page.screenshot({ clip });
  await page.waitForTimeout(400);
  const buf = await page.screenshot({ clip });
  return await page.evaluate(({CF,BC}) => {
    const r = document.querySelector("nav img").getBoundingClientRect();
    const cw = document.documentElement.clientWidth;
    return { bbox:+(r.left+BC*r.width).toFixed(2), ink:+(r.left+CF*r.width).toFixed(2), centre:+(cw/2).toFixed(2) };
  }, {CF,BC}).then(m => ({ buf, ...m }));
}
await shoot(0); // warm-up
const out = [];
for (const s of SHIFTS) {
  const r = await shoot(s.pct);
  fs.writeFileSync("/downloads/f-" + s.key + ".png", r.buf);
  const m = { ...s, ...r, bboxDelta: +(r.bbox - r.centre).toFixed(2), inkDelta: +(r.ink - r.centre).toFixed(2) };
  out.push(m);
  console.log(JSON.stringify(m));
}
const IMG_H = 384, LAB_H = 100, W = 1120, LINE_X = 560, TOP_H = 52;
const H = TOP_H + out.length * (LAB_H + IMG_H);
const html = `<!doctype html><html dir="rtl"><head><meta charset="utf-8"><style>
*{margin:0;padding:0;box-sizing:border-box}
body{background:#fff;font-family:"Noto Naskh Arabic","Noto Sans Arabic",system-ui,sans-serif;width:${W}px}
.wrap{position:relative;width:${W}px}
.top{height:${TOP_H}px;display:flex;align-items:center;justify-content:center;font-size:22px;font-weight:800;color:#e11d2e}
.row{border-top:1px solid #e6e6e6}
.lab{height:${LAB_H}px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px}
.l1{display:flex;align-items:center;gap:14px;font-size:28px;font-weight:800;color:#111}
.key{display:inline-flex;align-items:center;justify-content:center;width:46px;height:46px;border-radius:50%;background:#111;color:#fff;font-size:26px;font-weight:900}
.num{font-size:24px;font-weight:800;color:#111;direction:ltr;unicode-bidi:isolate;font-family:ui-monospace,monospace}
.note{font-size:17px;font-weight:600;color:#8a8a8a;direction:ltr;unicode-bidi:isolate}
img{display:block;width:${W}px;height:${IMG_H}px}
.line{position:absolute;top:0;bottom:0;width:3px;background:#e11d2e;left:${LINE_X}px;z-index:5}
</style></head><body><div class="wrap">
<div class="line"></div>
<div class="top">مركز المحتوى</div>
${out.map(r => `<div class="row"><div class="lab"><div class="l1"><span class="key">${r.n}</span><span class="num">${r.pct}%</span></div><div class="note">ink bbox centre ${r.bbox.toFixed(2)} px / content centre ${r.centre} px  (Δ ${r.bboxDelta > 0 ? "+" : ""}${r.bboxDelta})</div></div><img src="data:image/png;base64,${r.buf.toString("base64")}"></div>`).join("")}
</div></body></html>`;
const p2 = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
await p2.setContent(html, { waitUntil: "load" });
await p2.evaluate(() => Promise.all([...document.images].map(i => i.decode().catch(() => {}))));
await p2.waitForTimeout(900);
await p2.screenshot({ path: "/downloads/logo-filmstrip-320-8x.png", fullPage: true });
console.log("filmstrip", W, H);
await browser.close();
