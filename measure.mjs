import { chromium } from "playwright-core";
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
await page.addInitScript(() => { try { sessionStorage.setItem("wind-subscriber-game-shown", "1"); } catch (_) {} });
await page.goto("http://localhost:3100/", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(3500);
const data = await page.evaluate(() => {
  const search = document.querySelector('button[aria-label="البحث في المنتجات"]');
  const cluster = search.parentElement;
  return Array.from(cluster.children).map((el) => {
    const btn = el.tagName === "BUTTON" ? el : el.querySelector("button") || el;
    const svgs = btn.querySelectorAll("svg");
    const svg = svgs[svgs.length - 1];
    if (!svg) return { label: "no-svg", tag: el.tagName };
    const bb = svg.getBBox();
    const sw = parseFloat(getComputedStyle(svg).strokeWidth) || 1.5;
    const r = btn.getBoundingClientRect();
    const sr = svg.getBoundingClientRect();
    return {
      label: btn.getAttribute("aria-label") || "cart",
      frame: [Math.round(sr.width), Math.round(sr.height)],
      ink: [Number((bb.width + sw).toFixed(2)), Number((bb.height + sw).toFixed(2))],
      offset: [Number((bb.x - sw / 2).toFixed(2)), Number((bb.y - sw / 2).toFixed(2))],
      stroke: sw,
      left: Math.round(r.left), right: Math.round(r.right), gapToNext: null,
    };
  }).map((row, i, arr) => ({ ...row, gapToNext: i < arr.length - 1 ? arr[i + 1].left - row.right : null }));
});
console.log(JSON.stringify(data));
await browser.close();
