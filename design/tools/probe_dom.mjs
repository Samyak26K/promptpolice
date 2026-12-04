// Ask one harmless question on a real chat site and report what VeriL reads, plus DOM hints for selectors.
// Usage: CHROMIUM=<edge exe> node probe_dom.mjs <extensionDir> <site: chatgpt|perplexity>
import { chromium } from "playwright-core";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";

const [extDir, siteName] = process.argv.slice(2);
const SITES = {
  chatgpt: { url: "https://chatgpt.com/", input: "div[contenteditable='true'], textarea" },
  perplexity: { url: "https://www.perplexity.ai/", input: "#ask-input, div[contenteditable='true'], textarea" },
};
const site = SITES[siteName];
const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "veril-probe-")), {
  executablePath: process.env.CHROMIUM,
  headless: false,
  viewport: { width: 1280, height: 860 },
  args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`, "--window-position=-2400,0"],
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent("serviceworker");
const page = await ctx.newPage();
await page.goto(site.url, { waitUntil: "domcontentloaded" });
await wait(6000);
await page.screenshot({ path: path.join(os.tmpdir(), `probe-${siteName}-start.png`) });
console.log("shot:", path.join(os.tmpdir(), `probe-${siteName}-start.png`));
const input = page.locator(site.input).locator("visible=true").first();
console.log("input visible:", await input.isVisible().catch(() => false), await input.evaluate((e) => e.outerHTML.slice(0, 200)).catch(() => ""));
await input.click();
await page.keyboard.type("Who painted the Mona Lisa? One sentence.", { delay: 10 });
await page.keyboard.press("Enter");
await wait(20000);

const hints = await page.evaluate(() => {
  const out = [];
  const all = [...document.querySelectorAll("body *")];
  for (const el of all) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && /One sentence|Leonardo/i.test(n.textContent));
    if (!own) continue;
    const chain = [];
    let e = el;
    for (let i = 0; e && i < 7; i++, e = e.parentElement) {
      const attrs = [...e.attributes].filter((a) => /^(id|class|data-|role)/.test(a.name)).map((a) => `${a.name}="${a.value.slice(0, 60)}"`).join(" ");
      chain.push(`<${e.tagName.toLowerCase()} ${attrs}>`);
    }
    out.push({ text: el.textContent.trim().slice(0, 80), chain });
    if (out.length > 6) break;
  }
  return out;
});
console.log(JSON.stringify(hints, null, 1));
const tabId = await sw.evaluate(async () => (await chrome.tabs.query({ active: true }))[0]?.id);
const snap = await sw.evaluate(async (id) => chrome.tabs.sendMessage(id, { type: "VERIL_GET_SNAPSHOT" }), tabId).catch((e) => "ERR " + e.message);
console.log("SNAPSHOT:", JSON.stringify(snap)?.slice(0, 600));
const state = await sw.evaluate(async (id) => {
  return new Promise((res) => chrome.runtime.onMessage.hasListeners ? res("ok") : res("no"));
}, tabId);
void state;
console.log("PILL:", await page.evaluate(() => document.getElementById("veril-pill")?.shadowRoot?.querySelector("[data-root]")?.textContent?.trim() || "(none)"));
await page.screenshot({ path: path.join(os.tmpdir(), `probe-${siteName}.png`) });
await ctx.close();
