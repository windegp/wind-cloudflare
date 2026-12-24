import { chromium } from "playwright-core";
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox","--disable-dev-shm-usage","--disable-gpu"] });
const page = await browser.newPage({ viewport: { width: 1200, height: 300 }, deviceScaleFactor: 2 });
const which = process.argv[2] || "before";
await page.goto("file:///tmp/wc/strip/" + which + ".html");
await page.waitForTimeout(300);
await page.screenshot({ path: "/downloads/strip-" + which + ".png", fullPage: true });
await browser.close();
console.log("shot " + which);
