import { chromium } from "playwright-core";
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
for (const w of [320, 390, 1280]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => { try { sessionStorage.setItem("wind-subscriber-game-shown", "1"); } catch (_) {} });
  await page.goto("http://localhost:3101/", { waitUntil: "load" });
  await page.waitForTimeout(5000);
  await page.locator("nav").first().screenshot({ path: `/downloads/hdr-${w}.png` });
  await ctx.close();
}
await browser.close();
