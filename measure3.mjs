import { chromium } from "playwright-core";
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
const out = {};
for (const w of [320, 390, 1280]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push(String(e)));
  await page.addInitScript(() => { try { sessionStorage.setItem("wind-subscriber-game-shown", "1"); } catch (_) {} });
  await page.goto("http://localhost:3107/", { waitUntil: "load" });
  await page.waitForTimeout(4500);
  const d = await page.evaluate(() => {
    const nav = document.querySelector("nav");
    const row = nav.querySelector("div");
    const groups = [...row.children].filter((el) => el.tagName === "DIV" && el.className.includes("flex-1"));
    const pick = (el) => { const r = el.getBoundingClientRect(); return { x: +r.x.toFixed(1), right: +r.right.toFixed(1), w: +r.width.toFixed(1) }; };
    const btn = (l) => document.querySelector(`button[aria-label="${l}"]`);
    const allBtns = [...nav.querySelectorAll("button")];
    const menu = allBtns[0], cart = allBtns[allBtns.length - 1];
    const img = nav.querySelector("img");
    const right = groups[0], left = groups[1];
    const content = (g) => { const c = [...g.children]; const a = c[0].getBoundingClientRect(), b = c[c.length - 1].getBoundingClientRect(); return +(b.right - a.x).toFixed(1); };
    return {
      viewport: window.innerWidth,
      rowPadLeft: +row.getBoundingClientRect().x.toFixed(1),
      groups: { right: { ...pick(right), content: content(right) }, left: { ...pick(left), content: content(left) } },
      menu: pick(menu), bell: pick(btn("الإشعارات")), search: pick(btn("البحث في المنتجات")),
      account: pick(btn("الحساب")), cart: pick(cart), logo: pick(img),
      logoCenter: +((img.getBoundingClientRect().x + img.getBoundingClientRect().right) / 2).toFixed(1),
      viewportCenter: window.innerWidth / 2,
      delta: +(((img.getBoundingClientRect().x + img.getBoundingClientRect().right) / 2) - window.innerWidth / 2).toFixed(1),
      overflow: { right: right.scrollWidth - right.clientWidth, left: left.scrollWidth - left.clientWidth },
      btnSize: { bell: pick(btn("الإشعارات")).w, search: pick(btn("البحث في المنتجات")).w },
      logoSrc: (img ? (img.currentSrc || img.src) : null),
      logoNatural: (img ? [img.naturalWidth, img.naturalHeight] : null),
      logoAlt: (img ? img.alt : null),
      ink: (() => { const s = document.querySelector('button[aria-label="البحث في المنتجات"] svg'); const b = s.getBBox(); return { w: +(b.width + 1.5).toFixed(2), h: +(b.height + 1.5).toFixed(2) }; })(),
    };
  });
  d.errors = errs.slice(0, 2);
  out[w] = d;
  await page.locator("nav").first().screenshot({ path: `/downloads/hdr3-${w}.png` });
  await ctx.close();
}
console.log(JSON.stringify(out));
await browser.close();
