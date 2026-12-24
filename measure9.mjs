import { chromium } from "playwright-core";
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox","--disable-dev-shm-usage","--disable-gpu"] });
const out = {};
for (const w of [320, 390, 1280]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push(String(e)));
  await page.addInitScript(() => { try { sessionStorage.setItem("wind-subscriber-game-shown", "1"); } catch (_) {} });
  await page.goto("http://localhost:3109/", { waitUntil: "load" });
  await page.waitForTimeout(4000);
  const d = await page.evaluate(() => {
    const nav = document.querySelector("nav");
    const img = nav.querySelector("img");
    const btn = (l) => document.querySelector(`button[aria-label="${l}"]`);
    const all = [...nav.querySelectorAll("button")];
    const r = (el) => el.getBoundingClientRect();
    const menu = all[0], bell = btn("الإشعارات"), search = btn("البحث في المنتجات"), account = btn("الحساب"), cart = all[all.length - 1];
    const g = (a, b) => +(Math.max(r(a).x, r(b).x) - Math.min(r(a).right, r(b).right)).toFixed(2);
    const svgOf = (el) => el.querySelector("svg");
    const bellSvg = svgOf(bell);
    const iconInkCenter = bellSvg ? +((r(bellSvg).top + r(bellSvg).bottom) / 2).toFixed(2) : null;
    const logoTop = r(img).top, logoH = r(img).height;
    const logoCentroid = +(logoTop + 0.397 * logoH).toFixed(2);
    const logoBoxCenter = +(logoTop + logoH / 2).toFixed(2);
    return {
      viewport: window.innerWidth, clientWidth: document.documentElement.clientWidth,
      navTop: +r(nav).top.toFixed(2), navH: +r(nav).height.toFixed(2),
      barCenter: +((r(nav).top + r(nav).bottom) / 2).toFixed(2),
      boxes: { menu: [ +r(menu).width.toFixed(1), +r(menu).height.toFixed(1) ], bell: [ +r(bell).width.toFixed(1), +r(bell).height.toFixed(1) ], search: [ +r(search).width.toFixed(1), +r(search).height.toFixed(1) ], account: [ +r(account).width.toFixed(1), +r(account).height.toFixed(1) ], cart: [ +r(cart).width.toFixed(1), +r(cart).height.toFixed(1) ] },
      tops: { menu: +r(menu).top.toFixed(1), bell: +r(bell).top.toFixed(1), search: +r(search).top.toFixed(1), account: +r(account).top.toFixed(1), cart: +r(cart).top.toFixed(1) },
      gaps: { "menu-search": g(menu, search), "search-bell": g(search, bell), "bell-logo": g(bell, img), "logo-account": g(img, account), "account-cart": g(account, cart) },
      logo: { w: +r(img).width.toFixed(1), h: +logoH.toFixed(1), top: +logoTop.toFixed(2), boxCenter: logoBoxCenter, inkCentroid: logoCentroid },
      iconInkCenter, deltaLogoVsIcons: +(logoCentroid - iconInkCenter).toFixed(2),
      logoCenterX: +((r(img).x + r(img).right) / 2).toFixed(2), contentCenterX: +(document.documentElement.clientWidth / 2).toFixed(2),
      hamburgerInkH: (() => { const spans = menu.querySelectorAll("span[class*='h-[1.5px]']"); if (!spans.length) return null; const first = r(spans[0]), last = r(spans[spans.length - 1]); return +(last.bottom - first.top).toFixed(2); })(),
      iconInkH: bellSvg ? (() => { const b = bellSvg.getBBox(); return +(b.height + 1.5).toFixed(2); })() : null,
    };
  });
  // open the bell panel
  await page.evaluate(() => document.querySelector('button[aria-label="الإشعارات"]').click());
  await page.waitForTimeout(700);
  d.panel = await page.evaluate(() => {
    const p = document.querySelector('[role="dialog"][aria-label="الإشعارات"]');
    if (!p) return null;
    const r = p.getBoundingClientRect();
    const nav = document.querySelector("nav");
    const all = [...nav.querySelectorAll("button")];
    const cart = all[all.length - 1], img = nav.querySelector("img");
    const rc = cart.getBoundingClientRect(), ri = img.getBoundingClientRect();
    return {
      top: +r.top.toFixed(1), left: +r.left.toFixed(1), right: +r.right.toFixed(1), width: +r.width.toFixed(1), height: +r.height.toFixed(1),
      withinViewport: r.left >= 0 && r.right <= document.documentElement.clientWidth + 0.5,
      overlapsCart: !(r.top >= rc.bottom || r.bottom <= rc.top || r.left >= rc.right || r.right <= rc.left),
      overlapsLogo: !(r.top >= ri.bottom || r.bottom <= ri.top || r.left >= ri.right || r.right <= ri.left),
      gapFromBellBottom: +(r.top - document.querySelector('button[aria-label="الإشعارات"]').getBoundingClientRect().bottom).toFixed(1),
      bellRight: +document.querySelector('button[aria-label="الإشعارات"]').getBoundingClientRect().right.toFixed(1),
      gapPanelRightToBellRight: +(document.querySelector('button[aria-label="الإشعارات"]').getBoundingClientRect().right - r.right).toFixed(1),
    };
  });
  await page.screenshot({ path: `/downloads/panel-${w}.png`, clip: { x: 0, y: 0, width: w, height: 520 } });
  d.errors = errs.slice(0, 2);
  out[w] = d;
  await ctx.close();
}
console.log(JSON.stringify(out));
await browser.close();
