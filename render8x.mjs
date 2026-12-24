import { chromium } from "playwright-core";
import fs from "fs";
const CF = 61.9825/136;      // alpha-weighted ink centroid x / image width
const BC = 68/136;           // ink bbox centre / image width
const variants = [
  { key: "A", shift: 0,       label: "بدون إزاحة" },
  { key: "B", shift: 4.4246,  label: "يمين  +4.4246%" },
  { key: "C", shift: -4.4246, label: "شمال  −4.4246%" },
];
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox","--disable-dev-shm-usage","--disable-gpu"] });
const ctx = await browser.newContext({ viewport: { width: 320, height: 900 }, deviceScaleFactor: 8 });
const page = await ctx.newPage();
await page.addInitScript(() => { try { sessionStorage.setItem("wind-subscriber-game-shown", "1"); } catch (_) {} });
await page.goto("http://localhost:3109/", { waitUntil: "load" });
await page.waitForTimeout(3500);
const geo = await page.evaluate(() => {
  const img = document.querySelector("nav img");
  const r = img.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height, cw: document.documentElement.clientWidth };
});
const cropX = Math.round(geo.cw / 2 - 70);
const cropW = 140;
const cropY = Math.round(geo.top - 12);
const cropH = Math.round(geo.height + 24);
const lineX = (geo.cw / 2 - cropX) * 8;
const rows = [];
for (const v of variants) {
  const m = await page.evaluate(({ shift, CF, BC }) => {
    const img = document.querySelector("nav img");
    img.style.transition = "none";
    img.style.transform = "translate(" + shift + "%, 10.3%)";
    void img.offsetWidth;
    const r = img.getBoundingClientRect();
    const cw = document.documentElement.clientWidth;
    return {
      inkCentre: +(r.left + CF * r.width).toFixed(2),
      bboxCentre: +(r.left + BC * r.width).toFixed(2),
      boxCentre: +(r.left + r.width / 2).toFixed(2),
      contentCentre: +(cw / 2).toFixed(2),
      renderedW: +r.width.toFixed(2),
    };
  }, { shift: v.shift, CF, BC });
  await page.waitForTimeout(500);
  const buf = await page.screenshot({ clip: { x: cropX, y: cropY, width: cropW, height: cropH } });
  rows.push({ ...v, ...m, b64: buf.toString("base64") });
  console.log(v.key, JSON.stringify(m));
}
const H = rows.length * (cropH * 8 + 78);
const html = `<!doctype html><html dir="rtl"><head><meta charset="utf-8"><style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{background:#fff;font-family:"Noto Naskh Arabic","Noto Sans Arabic",sans-serif;width:1120px}
  .wrap{position:relative;width:1120px}
  .row{border-top:1px solid #e5e5e5}
  .lab{height:78px;display:flex;align-items:center;justify-content:center;gap:18px;font-size:26px;font-weight:700;color:#111}
  .key{display:inline-flex;align-items:center;justify-content:center;width:40px;height:40px;border-radius:50%;background:#111;color:#fff;font-size:22px;font-weight:900}
  .sub{font-size:19px;font-weight:500;color:#777;direction:ltr}
  img{display:block;width:1120px}
  .line{position:absolute;top:0;bottom:0;width:3px;background:#e11d2e;left:${lineX}px;z-index:5}
</style></head><body><div class="wrap">
<div class="line"></div>
${rows.map(r => `<div class="row"><div class="lab"><span class="key">${r.key}</span><span>${r.label}</span><span class="sub">bbox centre ${r.bboxCentre} / content centre ${r.contentCentre}</span></div><img src="data:image/png;base64,${r.b64}"></div>`).join("")}
</div></body></html>`;
const p2 = await browser.newPage({ viewport: { width: 1120, height: H }, deviceScaleFactor: 1 });
await p2.setContent(html, { waitUntil: "load" });
await p2.waitForTimeout(600);
await p2.screenshot({ path: "/downloads/logo-variants-320-8x.png", fullPage: true });
console.log("lineX", lineX, "crop", cropX, cropY, cropW, cropH, "geo", JSON.stringify(geo));
await browser.close();
