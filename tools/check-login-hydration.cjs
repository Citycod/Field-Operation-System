const { chromium } = require('../packages/form-builder/node_modules/@playwright/test');
async function main() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(`PAGE: ${error.message}`));
    page.on('requestfailed', request => { if (request.url().includes('/_next/')) errors.push(`FAILED: ${request.url().split('/_next/')[1]} ${request.failure()?.errorText}`); });
    page.on('response', response => { if (response.url().includes('/_next/') && response.status() >= 400) errors.push(`HTTP ${response.status()}: ${response.url().split('/_next/')[1]}`); });
    await page.goto('http://localhost:3000/login');
    await page.waitForTimeout(4000);
    const hydrated = await page.locator('form').evaluate(form => Object.keys(form).some(key => key.startsWith('__reactProps$')));
    process.stdout.write(JSON.stringify({ hydrated, errors: errors.slice(0, 12) }, null, 2) + '\n');
  } finally { await browser.close(); }
}
main().catch(error => { process.stderr.write(error.message + '\n'); process.exitCode = 1; });
