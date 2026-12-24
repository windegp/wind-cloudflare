import { chromium } from "playwright-core";
import fs from "fs";
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox","--disable-dev-shm-usage","--disable-gpu"] });
const ctx = await browser.newContext({ viewport: { width: 320, height: 900 }, deviceScaleFactor: 8 });
const page = await ctx.newPage();
await page.addInitScript(() => { try { sessionStorage.setItem("wind-subscriber-game-shown", "1"); } catch (_) {} });
await page.goto("http://localhost:3109/", { waitUntil: "load" });
await page.waitForTimeout(4000);
const geo = await page.evaluate(() => { const r = document.querySelector("nav img").getBoundingClientRect(); return {top:r.top,left:r.left,width:r.width,height:r.height,cw:document.documentElement.clientWidth}; });
const clip = { x: 90, y: Math.round(geo.top-12), width: 140, height: Math.round(geo.height+24) };
async function shoot(k, shift) {
  await page.evaluate((s) => { const i = document.querySelector("nav img"); i.style.transition="none"; i.style.transform = "translate(" + s + "%, 10.3%)"; void i.offsetWidth; }, shift);
  await page.waitForTimeout(700);
  await page.screenshot({ clip });                       // warm-up frame
  await page.waitForTimeout(400);
  const buf = await page.screenshot({ clip });
  fs.writeFileSync("/downloads/v-" + k + ".png", buf);
  return buf.length;
}
// warm-up on A twice so the very first 8x paint is not kept
await shoot("A", 0);
for (const [k, s] of [["A",0],["B",4.4246],["C",-4.4246]]) console.log(k, await shoot(k, s));
console.log(JSON.stringify(geo), JSON.stringify(clip));
await browser.close();
