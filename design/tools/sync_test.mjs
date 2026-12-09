// Sign-in sync test: extension <-> dashboard in one browser.
// Usage: CHROMIUM=<edge exe> node sync_test.mjs <extensionDir> <dashboardUrl> <apiUrl> <email> <password>
import { chromium } from "playwright-core";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";

const [extDir, dash, apiUrl, email, password] = process.argv.slice(2);
const userData = fs.mkdtempSync(path.join(os.tmpdir(), "veril-sync-"));
const ctx = await chromium.launchPersistentContext(userData, {
  executablePath: process.env.CHROMIUM, headless: false, viewport: { width: 1200, height: 800 },
  args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`, "--window-position=-2400,0"],
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
const extId = new URL(sw.url()).host;

let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : "  " + extra}`); };
const extUser = async () => (await sw.evaluate(async () => (await chrome.storage.local.get("veril.user"))["veril.user"])) || {};
const dashUser = async (p) => p.evaluate(async (api) => {
  const t = localStorage.getItem("veril.token");
  if (!t) return {};
  return fetch(api + "/api/v1/auth/me", { headers: { Authorization: "Bearer " + t } }).then((r) => r.json()).catch(() => ({}));
}, apiUrl);
const until = async (fn, ms = 25000) => { for (let i = 0; i < ms / 250; i++) { if (await fn()) return true; await wait(250); } return false; };
const panel = await ctx.newPage();
await panel.goto(`chrome-extension://${extId}/sidepanel.html`);
const extSend = (msg) => panel.evaluate((m) => chrome.runtime.sendMessage(m), msg);

// make sure the extension has its guest user first
await extSend({ type: "VERIL_REFRESH_USER" });

// 1) sign in on the dashboard -> extension follows
const d = await ctx.newPage();
await d.goto(dash + "/signin");
await d.fill('input[type="email"]', email);
await d.fill('input[type="password"]', password);
await d.click('button[type="submit"]');
check("dashboard sign-in -> extension signed in", await until(async () => (await extUser()).email === email), JSON.stringify(await extUser()));

// 2) sign out on the dashboard -> extension signs out
await d.goto(dash + "/settings");
await d.getByRole("button", { name: "Sign out", exact: true }).click();
check("dashboard sign-out -> extension signed out", await until(async () => (await extUser()).kind === "guest"), JSON.stringify(await extUser()));

// 3) sign in on the extension -> open dashboard tab follows
await d.goto(dash + "/");
await wait(1500);
const r = await extSend({ type: "VERIL_SIGN_IN", email, password });
check("extension sign-in ok", r?.ok, JSON.stringify(r));
check("extension sign-in -> dashboard signed in", await until(async () => (await dashUser(d)).email === email), JSON.stringify(await dashUser(d)));

// 4) sign out on the extension -> dashboard follows
await extSend({ type: "VERIL_SIGN_OUT" });
check("extension sign-out -> dashboard signed out", await until(async () => (await dashUser(d)).kind === "guest"), JSON.stringify(await dashUser(d)));

// 5) dashboard closed, sign in on the extension, then open the dashboard -> it catches up
await d.close();
await wait(1100);
await extSend({ type: "VERIL_SIGN_IN", email, password });
const d2 = await ctx.newPage();
await d2.goto(dash + "/");
check("dashboard opened later catches up", await until(async () => (await dashUser(d2)).email === email), JSON.stringify(await dashUser(d2)));

// 6) sign out everywhere from Settings -> extension signed out too
await d2.goto(dash + "/settings");
await d2.getByRole("button", { name: "Sign out everywhere" }).first().click();
await d2.locator(".dialog button", { hasText: "Sign out everywhere" }).click().catch(async () => {
  await d2.getByRole("dialog").getByRole("button", { name: "Sign out everywhere" }).click();
});
check("sign out everywhere -> extension signed out", await until(async () => (await extUser()).kind === "guest"), JSON.stringify(await extUser()));
check("sign out everywhere -> dashboard signed out", await until(async () => (await dashUser(d2)).kind === "guest"));

console.log(`\n${pass}/${pass + fail} passed`);
await ctx.close();
process.exit(fail ? 1 : 0);
