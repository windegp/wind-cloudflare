import { chromium } from "playwright-core";
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox","--disable-dev-shm-usage","--disable-gpu"] });
const page = await browser.newPage({ viewport: { width: 1160, height: 560 }, deviceScaleFactor: 2 });
await page.goto("file:///tmp/wc/strip/ba.html");
await page.waitForTimeout(300);
await page.screenshot({ path: "/downloads/icons-before-after.png", fullPage: true });
await browser.close();
console.log("shot ba");
