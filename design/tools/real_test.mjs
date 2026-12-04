// Try the VeriL extension on real chat sites that work without signing in.
// Sends one harmless question per site; the typing-guard test uses fake data and is never sent.
// Usage: CHROMIUM=<edge exe> node real_test.mjs <extensionDir> <outDir> [site,site]
import { chromium } from "playwright-core";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";

const [extDir, outDir, only] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const SITES = [
  { name: "chatgpt", url: "https://chatgpt.com/", input: "#prompt-textarea, div[contenteditable='true'], textarea" },
  { name: "perplexity", url: "https://www.perplexity.ai/", input: "textarea, div[contenteditable='true']" },
].filter((s) => !only || only.split(",").includes(s.name));
const QUESTION = "In one short paragraph: who painted the Mona Lisa, and in which city is it displayed?";
const FAKE = "my card 4111 1111 1111 1111 and mail test.user@example.com";

const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "veril-real-")), {
  executablePath: process.env.CHROMIUM,
  headless: false,
  viewport: { width: 1280, height: 860 },
  colorScheme: "dark",
  args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`, "--window-position=-2400,0"],
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const shadowText = (page, id) => page.evaluate((i) => document.getElementById(i)?.shadowRoot?.querySelector("[data-root]")?.textContent?.replace(/\s+/g, " ").trim() || "", id);

for (const site of SITES) {
  console.log(`\n=== ${site.name}`);
  const page = await ctx.newPage();
  try {
    await page.goto(site.url, { waitUntil: "domcontentloaded", timeout: 45000 });
    await wait(6000);
    await page.screenshot({ path: path.join(outDir, `${site.name}-0-loaded.png`) });
    const input = page.locator(site.input).locator("visible=true").first();
    if (!(await input.isVisible().catch(() => false))) {
      console.log("RESULT: no message box visible (sign-in wall or bot check). Stopping for this site.");
      continue;
    }

    // 1) typing guard with fake data (never sent)
    await input.click();
    await page.keyboard.type(FAKE, { delay: 15 });
    await wait(1500);
    console.log("GUARD:", await shadowText(page, "veril-guard"));
    await page.keyboard.press("Enter");
    await wait(800);
    const stillThere = (await input.evaluate((el) => el.value ?? el.innerText)).includes("4111 1111 1111 1111");
    console.log("Enter blocked (text still in box):", stillThere);
    await page.screenshot({ path: path.join(outDir, `${site.name}-1-guard.png`) });
    await page.evaluate(() => document.getElementById("veril-guard")?.shadowRoot?.querySelector("[data-mask]")?.click());
    await wait(1500);
    const boxText = await input.evaluate((el) => el.value ?? el.innerText);
    console.log("AFTER MASK:", JSON.stringify(boxText));
    // clear the box
    await input.click();
    await page.keyboard.press("Control+A");
    await page.keyboard.press("Backspace");
    await wait(800);

    // 2) ask a harmless question and wait for the pill
    await page.keyboard.type(QUESTION, { delay: 10 });
    await wait(500);
    await page.keyboard.press("Enter");
    let pill = "";
    for (let i = 0; i < 90; i++) {
      await wait(1000);
      pill = await shadowText(page, "veril-pill");
      if (pill && !/checking/i.test(pill)) break;
    }
    console.log("PILL:", pill || "(none)");
    await page.screenshot({ path: path.join(outDir, `${site.name}-2-pill.png`) });
    const [sw] = ctx.serviceWorkers();
    const state = await sw.evaluate(async (u) => {
      const [t] = await chrome.tabs.query({ url: u + "*" });
      return chrome.runtime.sendMessage ? null : t?.id;
    }, site.url).catch(() => null);
    void state;
    const read = await page.evaluate(() => {
      const p = document.getElementById("veril-pill");
      return p ? { attachedInPage: !p.style.position, parentTag: p.parentElement?.tagName } : null;
    });
    console.log("PILL placement:", JSON.stringify(read));
  } catch (e) {
    console.log("ERROR:", e.message.split("\n")[0]);
  }
}
await ctx.close();
