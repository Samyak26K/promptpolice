// Live test of the VeriL extension against the mock chat page.
// Usage: CHROMIUM=<edge/chrome exe> node ext_test.mjs <extensionDir> <outDir> <mockChatUrl>
import { chromium } from "playwright-core";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";

const [extDir, outDir, chatUrl] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const userData = fs.mkdtempSync(path.join(os.tmpdir(), "veril-ext-"));
const ctx = await chromium.launchPersistentContext(userData, {
  executablePath: process.env.CHROMIUM,
  headless: false,
  viewport: { width: 1280, height: 820 },
  colorScheme: "dark",
  args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`, "--window-position=-2400,0"],
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (page, name) => {
  await page.screenshot({ path: path.join(outDir, name) });
  console.log("saved", name);
};

let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
const extId = new URL(sw.url()).host;
console.log("extension id", extId);

// 1) chat page: answer is read after it settles, checked automatically, pill appears
const chat = await ctx.newPage();
chat.on("console", (m) => m.type() === "error" && console.log("[page error]", m.text()));
await chat.goto(chatUrl, { waitUntil: "load" });
let pill = "";
for (let i = 0; i < 40 && !/wrong|right|verified|check/i.test(pill.replace("checking", "")); i++) {
  await wait(1000);
  pill = await chat.evaluate(() => document.getElementById("veril-pill")?.shadowRoot?.querySelector("[data-root]")?.textContent?.replace(/\s+/g, " ").trim() || "");
}
console.log("PILL:", pill);
await shot(chat, "ext-01-pill.png");

// 2) side panel (opened as a page so it can be screenshotted), with the chat tab's state
const tabId = await sw.evaluate(async () => (await chrome.tabs.query({ url: "http://127.0.0.1:5190/*" }))[0]?.id);
const panel = await ctx.newPage();
await panel.setViewportSize({ width: 400, height: 860 });
await panel.goto(`chrome-extension://${extId}/sidepanel.html?tabId=${tabId}`);
await chat.bringToFront();
await wait(300);
// point the panel at the chat tab (it normally follows the active tab)
await panel.evaluate(async (id) => {
  const r = await chrome.runtime.sendMessage({ type: "VERIL_GET_STATE", tabId: id });
  window.__state = r;
}, tabId);
const panelState = await panel.evaluate(() => window.__state?.state?.entry?.status);
console.log("PANEL entry status:", panelState);
await panel.bringToFront();
await panel.reload();
await wait(1500);
console.log("PANEL TEXT:", (await panel.evaluate(() => document.body.innerText)).slice(0, 600).replace(/\n+/g, " | "));
await shot(panel, "ext-02-panel.png");

// 3) typing guard: PII in the message box -> strip, Enter blocked, Mask all
await chat.bringToFront();
await chat.click("#prompt-textarea");
await chat.type("#prompt-textarea", "refund my order, card 4111 1111 1111 1111, mail sam@example.com", { delay: 5 });
await wait(1200);
const strip = await chat.evaluate(() => document.getElementById("veril-guard")?.shadowRoot?.querySelector("[data-root]")?.textContent?.replace(/\s+/g, " ").trim() || "");
console.log("GUARD:", strip);
await chat.keyboard.press("Enter");
await wait(600);
console.log("after Enter, text still there:", (await chat.inputValue("#prompt-textarea")).length > 0);
await shot(chat, "ext-03-guard.png");
await chat.evaluate(() => document.getElementById("veril-guard")?.shadowRoot?.querySelector("[data-mask]")?.click());
await wait(900);
console.log("MASKED:", await chat.inputValue("#prompt-textarea"));
console.log("GUARD after mask:", await chat.evaluate(() => getComputedStyle(document.getElementById("veril-guard")).display));

// 4) prompt helper
await chat.fill("#prompt-textarea", "");
await chat.type("#prompt-textarea", "explain photosynthesis", { delay: 5 });
await wait(800);
await chat.evaluate(() => document.getElementById("veril-helper")?.shadowRoot?.querySelector("button")?.click());
await wait(6000);
console.log("HELPER:", await chat.evaluate(() => document.getElementById("veril-helper-card")?.shadowRoot?.querySelector("[data-root]")?.textContent?.replace(/\s+/g, " ").trim().slice(0, 300)));
await shot(chat, "ext-04-helper.png");

// 5) popup
const popup = await ctx.newPage();
await popup.setViewportSize({ width: 360, height: 600 });
await popup.goto(`chrome-extension://${extId}/popup.html`);
await wait(1500);
await shot(popup, "ext-05-popup.png");

// 6) settings + recent in panel
await panel.bringToFront();
await panel.click("[data-go=settings]");
await wait(1200);
await shot(panel, "ext-06-settings.png");
await panel.click("[data-go=history]");
await wait(1500);
await shot(panel, "ext-07-recent.png");

await ctx.close();
