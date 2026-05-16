import { chromium } from 'playwright';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';
import { createInterface } from 'readline';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ENV_PATH = join(__dirname, '.env');

function prompt(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((res) => rl.question(question, (ans) => { rl.close(); res(ans); }));
}

// Load .env if it exists
try {
  const lines = readFileSync(ENV_PATH, 'utf8').split('\n');
  for (const line of lines) {
    const [key, ...rest] = line.split('=');
    if (key && rest.length) process.env[key.trim()] = rest.join('=').trim();
  }
} catch {}

let USERNAME = process.env.WORKDAY_USERNAME;
let PASSWORD = process.env.WORKDAY_PASSWORD;
let TENANT = process.env.WORKDAY_TENANT;

// Prompt for any missing config, then save to .env
if (!USERNAME || !PASSWORD || !TENANT) {
  console.log('Missing configuration. Please provide the following:\n');
  TENANT = TENANT || await prompt('Workday company name:');
  USERNAME = USERNAME || await prompt('Username: ');
  PASSWORD = PASSWORD || await prompt('Password: ');
  writeFileSync(ENV_PATH, `WORKDAY_TENANT=${TENANT}\nWORKDAY_USERNAME=${USERNAME}\nWORKDAY_PASSWORD=${PASSWORD}\n`);
  console.log(`\nConfiguration saved to ${ENV_PATH}\n`);
}

const LOGIN_URL = `https://wd12.myworkday.com/${TENANT}/login.flex?redirect=n`;
const OUTPUT_DIR = resolve(__dirname, 'payslips');

mkdirSync(OUTPUT_DIR, { recursive: true });

async function waitForIdle(page, timeout = 10000) {
  await page.waitForLoadState('networkidle', { timeout }).catch(() => {});
}

// ── Launch ────────────────────────────────────────────────────────────────────
const browser = await chromium.launch({ headless: false, slowMo: 80 });
const context = await browser.newContext({
  viewport: { width: 1280, height: 900 },
  acceptDownloads: true,
});
const page = await context.newPage();

// ── 1. Login ──────────────────────────────────────────────────────────────────
console.log('\nLogging in…');
await page.goto(LOGIN_URL, { waitUntil: 'networkidle' });

await page.locator('input[type="email"], input[type="text"]').first().fill(USERNAME);
await page.locator('input[type="password"]').first().fill(PASSWORD);
await page.locator('button[type="submit"], input[type="submit"]').first().click();
await waitForIdle(page);

// Dismiss "Trust this device?" prompt if it appears
const skipSelector = '#root > div > div.css-1j096s0 > div > main > div > div > div > div.css-1noq5s9 > button.md6add4.m44a76b.css-1wxda22';
try {
  await page.waitForSelector(skipSelector, { timeout: 5000 });
  console.log('Dismissing "Trust this device?" prompt…');
  await page.evaluate((sel) => document.querySelector(sel).click(), skipSelector);
  await waitForIdle(page);
} catch {
  // prompt did not appear, continue
}

console.log('Logged in.');

// ── 2. Click "My Payslips" button ────────────────────────────────────────────
console.log('Waiting for My Payslips button…');
const myPayslipsBtn = page.getByRole('button', { name: /my payslips/i });
await myPayslipsBtn.waitFor({ state: 'visible', timeout: 30000 });
console.log('Found My Payslips button, clicking…');
await myPayslipsBtn.click({ force: true, timeout: 10000 });
await waitForIdle(page);
console.log('Payslips page loaded.');

// ── 3. Find all View buttons in the table ────────────────────────────────────
console.log('\nScanning payslip table…');

// Read the total number of payslips from the "X items" label
const totalLabel = page.locator('[data-automation-id="rowCountLabel"]');
await totalLabel.waitFor({ state: 'visible', timeout: 10000 });
const totalText = await totalLabel.textContent();
const totalMatch = totalText.match(/(\d+)\s*items/i);
const totalPayslips = totalMatch ? parseInt(totalMatch[1], 10) : 0;
console.log(`Total payslips reported: ${totalPayslips}`);

// View buttons are <button> elements containing <span class="WNOM">View</span>
const viewButtonSelector = 'table button';
const viewButtonFilter = { hasText: /^View$/ };
const viewButtons = page.locator(viewButtonSelector).filter(viewButtonFilter);
await viewButtons.first().waitFor({ state: 'visible', timeout: 15000 });

// Scroll to load all rows — Workday lazy-loads rows as you scroll
let loadedCount = await viewButtons.count();
console.log(`Loaded ${loadedCount} of ${totalPayslips} rows…`);

while (loadedCount < totalPayslips) {
  // Scroll the last loaded View button into view to trigger lazy loading
  const lastBtn = viewButtons.nth(loadedCount - 1);
  await lastBtn.scrollIntoViewIfNeeded();
  await page.waitForTimeout(1500); // give Workday time to load more rows

  const newCount = await viewButtons.count();
  if (newCount === loadedCount) {
    // No new rows loaded — try one more aggressive scroll and wait
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(2000);
    const retryCount = await viewButtons.count();
    if (retryCount === loadedCount) {
      console.log(`Loaded ${loadedCount} rows — no more rows loading, proceeding.`);
      break;
    }
    loadedCount = retryCount;
  } else {
    loadedCount = newCount;
  }
  console.log(`Loaded ${loadedCount} of ${totalPayslips} rows…`);
}

console.log(`All ${loadedCount} rows loaded.`);

// ── 4. For each row: right-click View → "View Printable Version" → download ──
for (let i = 0; i < loadedCount; i++) {
  const viewBtn = viewButtons.nth(i);

  // Scroll the button into view and wait for it to be visible
  await viewBtn.scrollIntoViewIfNeeded();
  await viewBtn.waitFor({ state: 'visible', timeout: 10000 });

  // Read the row text for a meaningful filename
  const rowText = await viewBtn.evaluate((el) => {
    const row = el.closest('tr');
    return row ? row.textContent.trim() : '';
  });

  // Extract the payment date (first date-like pattern in the row text)
  const dateMatch = rowText.match(/\d{2}\/\d{2}\/\d{4}/);
  const paymentDate = dateMatch ? dateMatch[0].replace(/\//g, '-') : `payslip_${i + 1}`;
  const filename = `payslip_${paymentDate}.pdf`;
  const outputPath = join(OUTPUT_DIR, filename);

  console.log(`\n[${i + 1}/${loadedCount}] ${paymentDate}`);

  // Right-click the View button to open the context menu
  console.log('  Right-clicking View…');
  await viewBtn.click({ button: 'right' });

  // Wait for the context menu item "View Printable Version"
  const printableOption = page.locator('text=/View Printable Version/i');
  await printableOption.waitFor({ state: 'visible', timeout: 10000 });
  console.log('  Clicking "View Printable Version"…');

  // Click and wait for the download
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 30000 }),
    printableOption.click(),
  ]);

  // Save the download to our output directory
  await download.saveAs(outputPath);
  console.log(`  Saved → ${outputPath}`);

  // Wait for any menu to close before the next row
  await page.waitForTimeout(500);
}

await browser.close();
console.log(`\nDone! ${loadedCount} payslips saved to:\n  ${OUTPUT_DIR}\n`);
