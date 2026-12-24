import { chromium } from "playwright-core";
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
for (const w of [320, 390, 1280]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => { try { sessionStorage.setItem("wind-subscriber-game-shown", "1"); } catch (_) {} });
  await page.goto("http://localhost:3100/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(3500);
  await page.screenshot({ path: `/downloads/p0-${w}-closed.png`, clip: { x: 0, y: 0, width: w, height: 170 } });
  const box = await page.evaluate(() => {
    const s = document.querySelector('button[aria-label="البحث في المنتجات"]');
    const c = document.querySelector('button[aria-label="الحساب"]');
    const b = document.querySelector('button[aria-label="الإشعارات"]');
    const cart = Array.from(s.parentElement.children).find((el) => el.tagName === "BUTTON" && !el.getAttribute("aria-label"));
    const logo = document.querySelector("nav img");
    const r = (el) => { const x = el.getBoundingClientRect(); return [Math.round(x.left), Math.round(x.right)]; };
    return { search: r(s), account: r(c), bell: r(b), cart: cart ? r(cart) : null, logo: logo ? r(logo) : null };
  });
  console.log(w, JSON.stringify(box));
  await ctx.close();
}
await browser.close();
