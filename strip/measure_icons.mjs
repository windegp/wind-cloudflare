import { chromium } from "playwright-core";
import fs from "fs";
const before = {
 cart: '<path d="M2.75 8.75h18.5l-1.9 10.6a2 2 0 0 1-2 1.9H6.65a2 2 0 0 1-2-1.9L2.75 8.75Z"/><path d="M8.8 8.75V5.95a3.2 3.2 0 0 1 6.4 0v2.8"/>',
 bell: '<path d="M17.75 8.5A5.75 5.75 0 0 0 6.25 8.5c0 6.4-3.5 7.5-3.5 8.4h18.5c0-.9-3.5-2-3.5-8.4"/><path d="M13.85 19.4a1.85 1.85 0 0 1-3.7 0"/>',
 account: '<circle cx="12" cy="7.25" r="4.5"/><path d="M2.75 21.25v-1.5a9.25 9.25 0 0 1 18.5 0v1.5"/>',
 search: '<circle cx="10" cy="10" r="7.25"/><line x1="15.2" y1="15.2" x2="21.25" y2="21.25"/>'
};
const after = JSON.parse(fs.readFileSync("/tmp/wc/strip/new.json","utf8"));
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox","--disable-dev-shm-usage","--disable-gpu"] });
const page = await browser.newPage();
const mk = (set, tag) => Object.entries(set).map(([k,b]) => `<svg id="${tag}-${k}" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${b}</svg>`).join("");
await page.setContent(`<body style="margin:0">${mk(before,"before")}${mk(after,"after")}</body>`);
const res = await page.evaluate(() => {
  const out = {};
  for (const svg of document.querySelectorAll("svg")) {
    const kids = [...svg.children];
    let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9,len=0;
    for (const k of kids) {
      const b = k.getBBox();
      x0=Math.min(x0,b.x); y0=Math.min(y0,b.y); x1=Math.max(x1,b.x+b.width); y1=Math.max(y1,b.y+b.height);
      try { len += k.getTotalLength(); } catch(e) { len += Math.max(b.width,b.height); }
    }
    const sw = 1.5;
    out[svg.id] = { w: +(x1-x0+sw).toFixed(2), h: +(y1-y0+sw).toFixed(2),
      x: +(x0-sw/2).toFixed(2), y: +(y0-sw/2).toFixed(2),
      cx: +(((x0+x1)/2)).toFixed(2), cy: +(((y0+y1)/2)).toFixed(2), len: +len.toFixed(1) };
  }
  return out;
});
console.log(JSON.stringify(res, null, 1));
await browser.close();
