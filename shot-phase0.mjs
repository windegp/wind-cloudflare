import { chromium } from "playwright-core";
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
const out = { widths: {}, errors: [] };

for (const w of [320, 390, 1280]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => { try { sessionStorage.setItem("wind-subscriber-game-shown", "1"); } catch (_) {} });
  page.on("pageerror", (e) => out.errors.push(String(e.message).slice(0, 120)));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("500")) out.errors.push(m.text().slice(0, 120)); });
  await page.goto("http://localhost:3100/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(3500);
  await page.screenshot({ path: `/downloads/p0-${w}-closed.png`, clip: { x: 0, y: 0, width: w, height: 110 } });

  // search
  await page.getByRole("button", { name: "البحث في المنتجات" }).first().click();
  await page.waitForTimeout(600);
  await page.fill('input[aria-label="ابحث عن منتج"]', "هودي");
  await page.waitForTimeout(1400);
  const results = await page.$$eval('div[role="dialog"] a[href^="/products/"]', (els) => els.map((e) => e.getAttribute("href")).slice(0, 5));
  await page.screenshot({ path: `/downloads/p0-${w}-search.png`, fullPage: false });
  out.widths[w] = { searchResults: results };
  await page.getByRole("button", { name: "إغلاق البحث" }).click();
  await page.waitForTimeout(400);

  // account sheet
  await page.getByRole("button", { name: "الحساب" }).first().click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: `/downloads/p0-${w}-account.png`, fullPage: false });
  await page.getByRole("button", { name: "إغلاق" }).click();
  await page.waitForTimeout(400);

  // regressions: bell + cart still work
  if (w === 390) {
    await page.getByRole("button", { name: "الإشعارات" }).click();
    await page.waitForTimeout(700);
    out.bellOpens = await page.$$eval('[role="dialog"][aria-label="الإشعارات"]', (n) => n.length);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    const cartBtn = await page.$('header button[aria-label="الحساب"]');
    const inks = await page.evaluate(() => {
      const btns = Array.from(document.querySelectorAll("header nav button")).filter((b) => b.querySelector("svg"));
      const labels = ["البحث في المنتجات", "الحساب", "الإشعارات", null];
      return btns.slice(-4).map((b, i) => {
        const svg = b.querySelector("svg");
        const bb = svg.getBBox();
        const sw = parseFloat(getComputedStyle(svg).strokeWidth) || 1.5;
        const r = b.getBoundingClientRect();
        return {
          label: b.getAttribute("aria-label") || labels[i] || "cart",
          frame: [Math.round(svg.getBoundingClientRect().width), Math.round(svg.getBoundingClientRect().height)],
          ink: [Number((bb.width + sw).toFixed(2)), Number((bb.height + sw).toFixed(2))],
          offset: [Number((bb.x - sw / 2).toFixed(2)), Number((bb.y - sw / 2).toFixed(2))],
          right: Math.round(r.right), left: Math.round(r.left),
        };
      });
    });
    out.icons = inks;
  }
  await ctx.close();
}
await browser.close();
console.log(JSON.stringify(out, null, 2));
