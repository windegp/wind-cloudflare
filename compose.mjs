import { chromium } from "playwright-core";
import fs from "fs";
const rows = [
  { key: "A", label: "بدون إزاحة", num: "0%", note: "bbox centre 152.50 / content centre 152.50 · ink centroid 150.91", file: "/downloads/d-A.png" },
  { key: "C", label: "شمال", num: "−4.4246%", note: "bbox centre 150.91 / content centre 152.50 · ink centroid 149.31", file: "/downloads/d-C.png" },
  { key: "D", label: "شمال أكتر", num: "−8.8492%", note: "bbox centre 149.31 / content centre 152.50 · ink centroid 147.72", file: "/downloads/d-D.png" },
];
const IMG_H = 384, LAB_H = 96, W = 1120, LINE_X = 560, TOP_H = 52;
const H = TOP_H + rows.length * (LAB_H + IMG_H);
const html = `<!doctype html><html dir="rtl"><head><meta charset="utf-8"><style>
*{margin:0;padding:0;box-sizing:border-box}
body{background:#fff;font-family:"Noto Naskh Arabic","Noto Sans Arabic",system-ui,sans-serif;width:${W}px}
.wrap{position:relative;width:${W}px}
.top{height:${TOP_H}px;display:flex;align-items:center;justify-content:center;font-size:22px;font-weight:800;color:#e11d2e;letter-spacing:.02em}
.row{border-top:1px solid #e6e6e6}
.lab{height:${LAB_H}px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px}
.l1{display:flex;align-items:center;gap:14px;font-size:28px;font-weight:800;color:#111}
.key{display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;border-radius:50%;background:#111;color:#fff;font-size:24px;font-weight:900}
.num{font-size:24px;font-weight:800;color:#111;direction:ltr;unicode-bidi:isolate;font-family:ui-monospace,monospace}
.note{font-size:17px;font-weight:600;color:#8a8a8a;direction:ltr;unicode-bidi:isolate}
img{display:block;width:${W}px;height:${IMG_H}px}
.line{position:absolute;top:0;bottom:0;width:3px;background:#e11d2e;left:${LINE_X}px;z-index:5}
</style></head><body><div class="wrap">
<div class="line"></div>
<div class="top">مركز المحتوى</div>
${rows.map(r => `<div class="row"><div class="lab"><div class="l1"><span class="key">${r.key}</span><span>${r.label}</span><span class="num" dir="ltr">${r.num}</span></div><div class="note">${r.note}</div></div><img src="data:image/png;base64,${fs.readFileSync(r.file).toString("base64")}"></div>`).join("")}
</div></body></html>`;
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox","--disable-dev-shm-usage","--disable-gpu"] });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
await page.setContent(html, { waitUntil: "load" });
await page.evaluate(() => Promise.all([...document.images].map(i => i.decode().catch(() => {}))));
await page.waitForTimeout(900);
await page.screenshot({ path: "/downloads/logo-variants-ACD-320-8x.png", fullPage: true });
console.log("done", W, H);
await browser.close();
