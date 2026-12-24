import { chromium } from "playwright-core";
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox","--disable-dev-shm-usage","--disable-gpu"] });
const out = {};
const CF = 61.9825/136; // alpha-weighted ink centroid x / image width
for (const w of [320, 390, 1280]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => { try { sessionStorage.setItem("wind-subscriber-game-shown", "1"); } catch (_) {} });
  await page.goto("http://localhost:3109/", { waitUntil: "load" });
  await page.waitForTimeout(3500);
  const d = await page.evaluate((CF) => {
    const nav = document.querySelector("nav");
    const img = nav.querySelector("img");
    const r = img.getBoundingClientRect();
    const cw = document.documentElement.clientWidth;
    const tf = getComputedStyle(img).transform;
    return {
      clientWidth: cw,
      renderedW: +r.width.toFixed(2), renderedH: +r.height.toFixed(2),
      transform: tf,
      inkCentreX: +(r.left + CF * r.width).toFixed(2),
      boxCentreX: +(r.left + r.width / 2).toFixed(2),
      contentCentreX: +(cw / 2).toFixed(2),
      inkMinusContent: +(r.left + CF * r.width - cw / 2).toFixed(2),
      boxMinusContent: +(r.left + r.width / 2 - cw / 2).toFixed(2),
      shiftPx: +(r.width * 0.044246).toFixed(2),
    };
  }, CF);
  out[w] = d;
  await ctx.close();
}
console.log(JSON.stringify(out));
await browser.close();
