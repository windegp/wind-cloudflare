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
    const cw = document.documentElement.clientWidth;
    return {
      viewport: window.innerWidth, clientWidth: cw,
      outer: {
        menuFromRight: +(cw - r(menu).right).toFixed(2),
        cartFromLeft: +r(cart).x.toFixed(2),
        accountFromLeft: +r(account).x.toFixed(2),
        mirrorDelta: +((cw - r(menu).right) - r(cart).x).toFixed(2),
      },
      boxes: { menu: [ +r(menu).width.toFixed(1), +r(menu).height.toFixed(1) ], bell: [ +r(bell).width.toFixed(1), +r(bell).height.toFixed(1) ], search: [ +r(search).width.toFixed(1), +r(search).height.toFixed(1) ], account: [ +r(account).width.toFixed(1), +r(account).height.toFixed(1) ], cart: [ +r(cart).width.toFixed(1), +r(cart).height.toFixed(1) ] },
      tops: { menu: +r(menu).top.toFixed(1), bell: +r(bell).top.toFixed(1), search: +r(search).top.toFixed(1), account: +r(account).top.toFixed(1), cart: +r(cart).top.toFixed(1) },
      gaps: { "menu-search": g(menu, search), "search-bell": g(search, bell), "bell-logo": g(bell, img), "logo-account": g(img, account), "account-cart": g(account, cart) },
      logo: { w: +r(img).width.toFixed(1), h: +r(img).height.toFixed(1), top: +r(img).top.toFixed(2) },
      logoCenterX: +((r(img).x + r(img).right) / 2).toFixed(2), contentCenterX: +(cw / 2).toFixed(2),
      logoCenterDelta: +(((r(img).x + r(img).right) / 2) - cw / 2).toFixed(2),
    };
  });
  await page.screenshot({ path: `/downloads/hdr-${w}-closed.png`, clip: { x: 0, y: 0, width: w, height: 200 } });
  await page.evaluate(() => document.querySelector('button[aria-label="الإشعارات"]').click());
  await page.waitForTimeout(800);
  d.panel = await page.evaluate(() => {
    const p = document.querySelector('[role="dialog"][aria-label="الإشعارات"]');
    if (!p) return null;
    const r = p.getBoundingClientRect();
    const cw = document.documentElement.clientWidth;
    const bell = document.querySelector('button[aria-label="الإشعارات"]');
    const rb = bell.getBoundingClientRect();
    const closeBtn = p.querySelector('[data-notif-close]');
    const rc = closeBtn.getBoundingClientRect();
    const svg = closeBtn.querySelector('svg').getBoundingClientRect();
    const title = [...p.querySelectorAll('h3')].find(el => el.textContent.trim() === "الإشعارات");
    const rt = title.getBoundingClientRect();
    const header = closeBtn.parentElement.getBoundingClientRect();
    return {
      top: +r.top.toFixed(1), left: +r.left.toFixed(1), right: +r.right.toFixed(1), width: +r.width.toFixed(1), height: +r.height.toFixed(1),
      gapBelowBell: +(r.top - rb.bottom).toFixed(1),
      panelRightMinusBellRight: +(r.right - rb.right).toFixed(1),
      withinViewport: r.left >= 0 && r.right <= cw + 0.5,
      close: { x: +rc.x.toFixed(1), right: +rc.right.toFixed(1), w: +rc.width.toFixed(1), h: +rc.height.toFixed(1), fromPanelRight: +(r.right - rc.right).toFixed(1), fromPanelLeft: +(rc.x - r.left).toFixed(1) },
      closeSvg: { w: +svg.width.toFixed(1), h: +svg.height.toFixed(1) },
      title: { x: +rt.x.toFixed(1), right: +rt.right.toFixed(1), fromPanelLeft: +(rt.x - r.left).toFixed(1), fromPanelRight: +(r.right - rt.right).toFixed(1) },
      closeIsRightOfTitle: rc.x > rt.x,
      headerH: +header.height.toFixed(1),
      dir: getComputedStyle(p).direction,
      headerDir: getComputedStyle(closeBtn.parentElement).direction,
      flexDir: getComputedStyle(closeBtn.parentElement).flexDirection,
      gapBetweenCloseAndTitle: +(rt.right - rc.x).toFixed(1),
    };
  });
  await page.screenshot({ path: `/downloads/hdr-${w}-panel.png`, clip: { x: 0, y: 0, width: w, height: 560 } });
  d.errors = errs.slice(0, 2);
  out[w] = d;
  await ctx.close();
}
console.log(JSON.stringify(out));
await browser.close();
