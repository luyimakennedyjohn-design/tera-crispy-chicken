// Browser test for /book/ (diner) and /host/ (staff). Run via tests/e2e/run.sh.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// require() so a globally installed Playwright (NODE_PATH) is found too.
const { chromium, devices } = createRequire(import.meta.url)("playwright");
const BASE = process.env.BASE;
const here = path.dirname(fileURLToPath(import.meta.url));
const shots = path.join(here, "screenshots");
await mkdir(shots, { recursive: true });

const browser = await chromium.launch();
const step = (s) => console.log("  ✓ " + s);
const errors = [];

try {
  // ------------------------------------------------------------ diner (phone)
  const phone = await browser.newContext({ ...devices["Pixel 5"] });
  await phone.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  const page = await phone.newPage();
  page.on("pageerror", (e) => errors.push(e.message));

  async function book({ party, dateIdx, name, tel, notes }) {
    await page.goto(BASE + "/book/", { waitUntil: "domcontentloaded" });
    await page.locator("#partyChips .chip", { hasText: new RegExp(`^${party}$`) }).click();
    await page.locator("#dateChips .chip").nth(dateIdx).click();
    const slot = page.locator("#timeGrid .chip:not([disabled])").first();
    await slot.waitFor();
    const time = (await slot.textContent()).trim();
    await slot.click();
    await page.fill("#name", name);
    await page.fill("#phone", tel);
    if (notes) await page.fill("#notes", notes);
    return time;
  }

  // 1. Simple booking → instantly confirmed
  const t1 = await book({ party: 4, dateIdx: 2, name: "Aisha Namuli", tel: "0772 123 456", notes: "Birthday 🎂" });
  await page.screenshot({ path: path.join(shots, "1-book-form.png"), fullPage: true });
  await page.click("#bookBtn");
  await page.locator("#doneCard").waitFor();
  assert.equal((await page.textContent("#doneBadge")).trim(), "Confirmed");
  const code1 = (await page.textContent("#doneCode")).trim();
  assert.match(code1, /^[A-Z2-9]{6}$/);
  assert.match(await page.textContent("#doneSummary"), new RegExp(t1.replace(/\s/g, "\\s?")));
  assert.match(await page.getAttribute("#waShare", "href"), /wa\.me/);
  await page.screenshot({ path: path.join(shots, "2-book-confirmed.png"), fullPage: true });
  step(`diner books 4 people at ${t1} → confirmed, code ${code1}`);

  // 2. Large group → deposit hold with MoMo instructions
  await book({ party: 10, dateIdx: 2, name: "Kato Office Party", tel: "0701 555 000" }).catch(async () => {
    // party 10 needs the 13+ select only if max_party > 12; 10 is a chip
    throw new Error("could not pick slot for party of 10");
  });
  assert.ok(await page.isVisible("#depositNote"), "deposit note shown before booking");
  await page.click("#bookBtn");
  await page.locator("#doneCard").waitFor();
  assert.equal((await page.textContent("#doneBadge")).trim(), "Awaiting deposit");
  assert.match(await page.textContent("#donePay"), /UGX 20,000.*0393 003 461/s);
  const code2 = (await page.textContent("#doneCode")).trim();
  await page.screenshot({ path: path.join(shots, "3-book-deposit.png"), fullPage: true });
  step(`party of 10 → held pending UGX 20,000 MoMo deposit, code ${code2}`);

  // 3. Errors are friendly
  await book({ party: 2, dateIdx: 2, name: "Bad Number", tel: "12345678901" });
  await page.click("#bookBtn");
  await page.locator("#bookError").waitFor();
  assert.match(await page.textContent("#bookError"), /valid phone number/);
  step("invalid phone shows a friendly error");

  // 4. Manage link: find + cancel
  await page.goto(`${BASE}/book/?code=${code1}`, { waitUntil: "domcontentloaded" });
  await page.locator("#foundCard").waitFor(); // phone remembered from this device
  assert.match(await page.textContent("#foundSummary"), /Aisha Namuli/);
  page.once("dialog", (d) => d.accept());
  await page.click("#cancelBtn");
  await page.locator("#foundBadge", { hasText: "Cancelled" }).waitFor();
  assert.ok(await page.isHidden("#cancelBtn"));
  await page.screenshot({ path: path.join(shots, "4-manage-cancelled.png"), fullPage: true });
  step("guest opens SMS manage link and cancels");

  // 5. Wrong phone can't see a booking
  const other = await browser.newContext();
  await other.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  const p2 = await other.newPage();
  await p2.goto(`${BASE}/book/?code=${code2}`, { waitUntil: "domcontentloaded" });
  await p2.fill("#mPhone", "0772 000 999");
  await p2.click("#findBtn");
  await p2.locator("#findError").waitFor();
  assert.match(await p2.textContent("#findError"), /couldn't find/);
  step("someone else's phone number cannot look up the booking");

  // 6. Demo mode when the config still holds placeholders
  const demoCfg = 'window.BOOKING_CONFIG={supabaseUrl:"https://YOUR-PROJECT-REF.supabase.co",supabaseAnonKey:"YOUR-SUPABASE-ANON-KEY",restaurantSlug:"tera-crispy-chicken"};';
  await p2.route("**/assets/booking-config.js", (r) => r.fulfill({ contentType: "text/javascript", body: demoCfg }));
  await p2.goto(`${BASE}/book/`, { waitUntil: "domcontentloaded" });
  await p2.locator("#demoBanner").waitFor();
  await p2.locator("#dateChips .chip").nth(2).click();
  await p2.locator("#timeGrid .chip").first().waitFor();
  step("placeholder config runs the page in demo mode");
  await other.close();

  // ------------------------------------------------------------ host (tablet)
  const tablet = await browser.newContext({ ...devices["iPad (gen 7) landscape"] });
  await tablet.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  const host = await tablet.newPage();
  host.on("pageerror", (e) => errors.push(e.message));
  await host.goto(BASE + "/host/", { waitUntil: "domcontentloaded" });
  await host.fill("#email", "host@tera.test");
  await host.fill("#password", "wrong");
  await host.click("#loginBtn");
  await host.locator("#loginError", { hasText: "Wrong email or password" }).waitFor();
  await host.fill("#password", "test-password");
  await host.click("#loginBtn");
  await host.locator("#appView").waitFor();
  assert.equal((await host.textContent("#rName")).trim(), "Tera Crispy Chicken");
  step("staff signs in to the host stand");

  // Walk-in today
  await host.click("#walkInBtn");
  await host.fill("#wParty", "3");
  await host.fill("#wName", "Musa");
  await host.click("#walkInForm button[value=ok]");
  await host.locator(".row.seated", { hasText: "Musa" }).waitFor();
  assert.equal((await host.textContent("#sSeated")).trim(), "3");
  step("walk-in of 3 seated now");

  // Go to the booking day (2 days ahead)
  await host.click("#nextDay");
  await host.click("#nextDay");
  const big = host.locator(".row", { hasText: "Kato Office Party" });
  await big.waitFor();
  assert.equal(await host.locator(".row", { hasText: "Aisha Namuli" }).count(), 0, "cancelled hidden in Active view");
  await host.click(".filter button[data-f=all]");
  await host.locator(".row.cancelled", { hasText: "Aisha Namuli" }).waitFor();
  await host.click(".filter button[data-f=active]");
  assert.equal((await host.textContent("#sDeposits")).trim(), "1");

  host.once("dialog", (d) => d.accept("MP241128.1530.A12345"));
  await big.locator("button", { hasText: "Deposit received" }).click();
  await host.locator(".row.confirmed", { hasText: "Kato Office Party" }).waitFor();
  assert.equal((await host.textContent("#sDeposits")).trim(), "0");
  step("host records MoMo deposit → booking confirmed");

  // Phone booking
  await host.click("#phoneBtn");
  await host.fill("#pTime", "13:15");
  await host.fill("#pParty", "5");
  await host.fill("#pName", "Grace (phone)");
  await host.fill("#pPhone", "0752 111 222");
  await host.click("#phoneForm button[value=ok]");
  const grace = host.locator(".row", { hasText: "Grace (phone)" });
  await grace.waitFor();
  assert.match(await grace.textContent(), /1:15/);
  step("host adds a phone booking at 1:15 pm");

  await grace.locator("button", { hasText: "Seat" }).click();
  await host.locator(".row.seated", { hasText: "Grace (phone)" }).waitFor();
  await host.locator(".row.seated", { hasText: "Grace (phone)" }).locator("button", { hasText: "Done" }).click();
  await host.locator(".row", { hasText: "Grace (phone)" }).waitFor({ state: "detached" });
  step("seat → done moves the booking off the active list");
  await host.screenshot({ path: path.join(shots, "5-host-stand.png"), fullPage: true });

  // Cross-check: the diner page reflects the confirmed deposit
  await page.goto(`${BASE}/book/?code=${code2}`, { waitUntil: "domcontentloaded" });
  await page.fill("#mPhone", "0701 555 000");
  await page.click("#findBtn");
  await page.locator("#foundBadge", { hasText: "Confirmed" }).waitFor();
  step("guest sees the booking confirmed after the deposit");

  assert.deepEqual(errors, [], "no uncaught page errors");
  console.log("E2E TESTS PASSED — screenshots in " + shots);
} finally {
  await browser.close();
}
