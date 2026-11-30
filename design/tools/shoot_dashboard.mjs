// Screenshot every dashboard page (light, dark, mobile).
// Usage: node shoot_dashboard.mjs <outDir> [dashboardUrl] [apiUrl]
// Needs playwright-core and a Chromium browser (set CHROMIUM to e.g. Edge's msedge.exe).
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";

const [outDir, dash = "http://localhost:5180", apiBase = "http://127.0.0.1:8001"] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });

const traces = await (await fetch(`${apiBase}/api/v1/traces?flagged=true&limit=20`)).json();
const mixed = traces.items.find((t) => t.claims_checked >= 2 && t.supported >= 1) || traces.items[0];

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM, headless: true });
const pages = [
  ["01-check-empty", "/"],
  ["03-history", "/history"],
  ["04-trace-detail", `/history/${mixed?.id}`],
  ["05-insights", "/insights"],
  ["06-policies", "/policies"],
  ["07-settings", "/settings"],
];

for (const [scheme, viewport, suffix] of [
  ["light", { width: 1440, height: 900 }, "light"],
  ["dark", { width: 1440, height: 900 }, "dark"],
  ["light", { width: 390, height: 844 }, "mobile"],
]) {
  const ctx = await browser.newContext({ viewport, colorScheme: scheme, deviceScaleFactor: suffix === "mobile" ? 2 : 1 });
  const page = await ctx.newPage();
  for (const [name, route] of pages) {
    await page.goto(dash + route, { waitUntil: "networkidle" });
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(outDir, `${name}-${suffix}.png`), fullPage: true });
    console.log("saved", `${name}-${suffix}.png`);
  }
  // live check with the built-in example
  await page.goto(dash + "/", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Use an example" }).click();
  await page.getByRole("button", { name: "Check answer" }).click();
  await page.waitForTimeout(1800);
  if (suffix === "light") await page.screenshot({ path: path.join(outDir, `02a-check-progress-${suffix}.png`) });
  await page.waitForSelector(".verdict", { timeout: 90000 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(outDir, `02-check-result-${suffix}.png`), fullPage: true });
  console.log("saved", `02-check-result-${suffix}.png`);
  await ctx.close();
}
await browser.close();
