// Types ordinary text (never sent) into real chat sites and reports where VeriL's buttons appear.
// Usage: CHROMIUM=<exe> node chip_test.mjs <extensionDir> <outDir>
import { chromium } from "playwright-core";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";

const [extDir, outDir] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const SITES = [
  ["chatgpt", "https://chatgpt.com/"],
  ["gemini", "https://gemini.google.com/app"],
  ["claude", "https://claude.ai/new"],
  ["perplexity", "https://www.perplexity.ai/"],
];
const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "veril-chip-")), {
  executablePath: process.env.CHROMIUM,
  headless: false,
  viewport: { width: 1280, height: 860 },
  args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`, "--window-position=-2400,0"],
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
for (const [name, url] of SITES) {
  const page = await ctx.newPage();
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 40000 });
    await wait(6000);
    const input = page.locator("textarea, div[contenteditable='true'], [contenteditable='plaintext-only']").locator("visible=true").first();
    if (!(await input.isVisible().catch(() => false))) {
      console.log(name, "-> no message box (sign-in page)");
      continue;
    }
    await input.click();
    await page.keyboard.type("explain how vaccines work", { delay: 20 });
    await wait(1200);
    const info = await page.evaluate(() => {
      const box = (id) => {
        const h = document.getElementById(id);
        if (!h) return "missing";
        const r = h.getBoundingClientRect();
        return `${h.style.display} at x=${Math.round(r.left)} y=${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`;
      };
      return { helper: box("veril-helper"), guard: box("veril-guard"), viewport: `${innerWidth}x${innerHeight}` };
    });
    console.log(name, "->", JSON.stringify(info));
    await page.screenshot({ path: path.join(outDir, `${name}-typing.png`) });
  } catch (e) {
    console.log(name, "ERROR", e.message.split("\n")[0]);
  }
}
await ctx.close();
