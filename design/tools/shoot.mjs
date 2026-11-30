// Usage: node shoot.mjs <extensionDir> <outDir> <dashboardUrl> <mockChatUrl>
import { chromium } from "playwright-core";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";

const [extDir, outDir, dashUrl, chatUrl] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const userData = fs.mkdtempSync(path.join(os.tmpdir(), "verilshot-"));
const ctx = await chromium.launchPersistentContext(userData, {
  executablePath: process.env.CHROMIUM,
  headless: false,
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
  args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`, "--window-position=-2400,0"],
});
const shot = async (page, name, opts = {}) => {
  await page.screenshot({ path: path.join(outDir, name), ...opts });
  console.log("saved", name);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- Dashboard
const dash = await ctx.newPage();
await dash.goto(dashUrl, { waitUntil: "networkidle" });
await wait(1500);
await shot(dash, "dashboard-01-empty.png");
await shot(dash, "dashboard-02-empty-fullpage.png", { fullPage: true });
await dash.fill("#prompt", "Who is the current CEO of Tesla and how many moons does Earth have?");
await dash.fill("#response", "Elon Musk is the CEO of Tesla. Earth has two moons, the larger one called Luna and a smaller one discovered in 2019. Contact support@tesla-example.com.");
await dash.getByRole("button", { name: /analy/i }).first().click();
await dash.waitForTimeout(1000);
try { await dash.waitForSelector("text=/Confidence Score/i", { timeout: 120000 }); } catch { console.log("no result appeared"); }
await wait(1500);
await shot(dash, "dashboard-03-result.png");
await shot(dash, "dashboard-04-result-fullpage.png", { fullPage: true });

// ---- Extension id
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
const extId = new URL(sw.url()).host;
console.log("extension id", extId);

// ---- Overlay on mock chat page
const chat = await ctx.newPage();
await chat.goto(chatUrl, { waitUntil: "load" });
await wait(4000);
await shot(chat, "extension-01-overlay-initial.png");
// try to trigger analysis via any visible analyze button inside shadow roots
const clicked = await chat.evaluate(() => {
  const hosts = [...document.querySelectorAll("*")].filter((e) => e.shadowRoot);
  for (const h of hosts) {
    const b = [...h.shadowRoot.querySelectorAll("button")].find((x) => /analy|refresh/i.test(x.textContent));
    if (b) { b.click(); return b.textContent.trim(); }
  }
  const fab = document.getElementById("safenet-ai-analyze-fab");
  if (fab) { fab.click(); return "fab"; }
  return null;
});
console.log("overlay click:", clicked);
await wait(60000);
await shot(chat, "extension-02-overlay-analyzed.png");
await chat.click("#prompt-textarea");
await chat.keyboard.type("My card number is 4111 1111 1111 1111 and my email is samyak@example.com", { delay: 15 });
await wait(2500);
await shot(chat, "extension-03-realtime-policy-typing.png");

// ---- Popup (rendered as a tab at popup size)
const popup = await ctx.newPage();
await popup.setViewportSize({ width: 400, height: 640 });
await popup.goto(`chrome-extension://${extId}/popup.html`);
await wait(2500);
await shot(popup, "extension-04-popup.png", { fullPage: true });

await ctx.close();
