import { chromium } from "playwright-core";
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox","--disable-dev-shm-usage","--disable-gpu"] });
const out = {};
for (const w of [320, 390, 1280]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => { try { sessionStorage.setItem("wind-subscriber-game-shown", "1"); } catch (_) {} });
  await page.goto("http://localhost:3107/", { waitUntil: "load" });
  await page.waitForTimeout(4000);
  const d = await page.evaluate(() => {
    const r = (el) => { const b = el.getBoundingClientRect(); return { top: +b.top.toFixed(1), bottom: +b.bottom.toFixed(1), h: +b.height.toFixed(1) }; };
    const nav = document.querySelector("nav");
    const wrapper = nav.parentElement;
    const ann = wrapper.firstElementChild;
    const main = document.querySelector("main");
    const img = nav.querySelector("img");
    const cs = getComputedStyle(nav);
    const mainTopContent = main ? main.firstElementChild : null;
    const firstSection = main ? [...main.children].find((el) => el.getBoundingClientRect().height > 100) : null;
    const buttons = [...nav.querySelectorAll("button")].map((b) => r(b));
    return {
      viewport: window.innerWidth,
      announcement: r(ann),
      nav: { ...r(nav), cssHeight: cs.height, cssMinHeight: cs.minHeight },
      wrapper: r(wrapper),
      main: main ? { ...r(main), paddingTop: getComputedStyle(main).paddingTop } : null,
      firstSectionTop: firstSection ? +firstSection.getBoundingClientRect().top.toFixed(1) : null,
      logo: img ? { ...r(img), w: +img.getBoundingClientRect().width.toFixed(1) } : null,
      iconBoxes: buttons.map((b) => b.h),
      overlapMain: main ? +(wrapper.getBoundingClientRect().bottom - main.getBoundingClientRect().top).toFixed(1) : null,
      bodyScrollHeight: document.body.scrollHeight,
    };
  });
  out[w] = d;
  await page.locator("nav").first().screenshot({ path: `/downloads/geom-${w}.png` });
  await ctx.close();
}
console.log(JSON.stringify(out));
await browser.close();
