import { chromium } from "playwright-core";
import fs from "fs";
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox","--disable-dev-shm-usage","--disable-gpu"] });
const ctx = await browser.newContext({ viewport: { width: 320, height: 900 }, deviceScaleFactor: 8 });
const page = await ctx.newPage();
await page.addInitScript(() => { try { sessionStorage.setItem("wind-subscriber-game-shown", "1"); } catch (_) {} });
await page.goto("http://localhost:3109/", { waitUntil: "load" });
await page.waitForTimeout(4000);
const CF = 61.9825/136, BC = 68/136;
const geo = await page.evaluate(() => { const r = document.querySelector("nav img").getBoundingClientRect(); return {top:r.top,left:r.left,width:r.width,height:r.height,cw:document.documentElement.clientWidth}; });
const clip = { x: 90, y: Math.round(geo.top-12), width: 140, height: Math.round(geo.height+24) };
async function shoot(k, shift) {
  await page.evaluate((s) => { const i = document.querySelector("nav img"); i.style.transition="none"; i.style.transform = "translate(" + s + "%, 10.3%)"; void i.offsetWidth; }, shift);
  await page.waitForTimeout(700);
  await page.screenshot({ clip });
  await page.waitForTimeout(400);
  const buf = await page.screenshot({ clip });
  fs.writeFileSync("/downloads/d-" + k + ".png", buf);
  const m = await page.evaluate(({CF,BC}) => {
    const r = document.querySelector("nav img").getBoundingClientRect();
    const cw = document.documentElement.clientWidth;
    return { cw, renderedW:+r.width.toFixed(2), box:+(r.left+r.width/2).toFixed(2), bbox:+(r.left+BC*r.width).toFixed(2), ink:+(r.left+CF*r.width).toFixed(2), centre:+(cw/2).toFixed(2) };
  }, {CF,BC});
  console.log(k, shift, JSON.stringify(m), "boxΔ", +(m.box-m.centre).toFixed(2), "inkΔ", +(m.ink-m.centre).toFixed(2));
}
await shoot("A", 0);
for (const [k,s] of [["A",0],["C",-4.4246],["D",-8.8492]]) await shoot(k,s);
console.log("geo", JSON.stringify(geo), "clip", JSON.stringify(clip));
await browser.close();
