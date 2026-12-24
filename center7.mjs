import { chromium } from "playwright-core";
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox","--disable-dev-shm-usage","--disable-gpu"] });
const out = {};
for (const w of [320, 360, 390, 414, 768, 1024, 1280]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push(String(e)));
  await page.addInitScript(() => { try { sessionStorage.setItem("wind-subscriber-game-shown", "1"); } catch (_) {} });
  await page.goto("http://localhost:3108/", { waitUntil: "load" });
  await page.waitForTimeout(4000);
  const d = await page.evaluate(() => {
    const nav = document.querySelector("nav");
    const row = nav.querySelector("div");
    const groups = [...row.children].filter((el) => el.tagName === "DIV" && el.className.includes("flex-1"));
    const img = nav.querySelector("img");
    const all = [...nav.querySelectorAll("button")];
    const btn = (l) => document.querySelector(`button[aria-label="${l}"]`);
    const r = (el) => el.getBoundingClientRect();
    const main = document.querySelector("main");
    const firstSection = main ? [...main.children].find((el) => el.getBoundingClientRect().height > 100) : null;
    const logoC = (r(img).x + r(img).right) / 2;
    const contentW = document.documentElement.clientWidth;
    return {
      viewport: window.innerWidth,
      clientWidth: contentW,
      scrollbar: window.innerWidth - contentW,
      logo: { w: +r(img).width.toFixed(1), h: +r(img).height.toFixed(1), x: +r(img).x.toFixed(1), right: +r(img).right.toFixed(1) },
      logoCenter: +logoC.toFixed(2),
      contentCenter: +(contentW / 2).toFixed(2),
      deltaContent: +(logoC - contentW / 2).toFixed(2),
      groups: groups.map((g) => +r(g).width.toFixed(2)),
      groupContent: groups.map((g) => +([...g.children].reduce((s, c) => s + r(c).width, 0)).toFixed(1)),
      navH: +r(nav).height.toFixed(1),
      annH: +r(nav.parentElement.firstElementChild).height.toFixed(1),
      headerBottom: +r(nav.parentElement).bottom.toFixed(1),
      heroTop: firstSection ? +r(firstSection).top.toFixed(1) : null,
      menuText: (() => { const t = all[0].querySelector("span.hidden, span"); return t ? t.textContent.trim() : null; })(),
      menuW: +r(all[0]).width.toFixed(1),
      bellX: +r(btn("الإشعارات")).x.toFixed(1),
      gapLogoBell: +(r(btn("الإشعارات")).x - r(img).right).toFixed(1),
      gapAccountLogo: +(r(img).x - r(btn("الحساب")).right).toFixed(1),
      cartX: +r(all[all.length - 1]).x.toFixed(1),
      iconH: +r(btn("الإشعارات")).height.toFixed(1),
      iconTop: +r(btn("الإشعارات")).top.toFixed(1),
      navTop: +r(nav).top.toFixed(1),
    };
  });
  d.errors = errs.slice(0, 2);
  out[w] = d;
  await page.locator("nav").first().screenshot({ path: `/downloads/logo-${w}.png` });
  await ctx.close();
}
console.log(JSON.stringify(out));
await browser.close();
