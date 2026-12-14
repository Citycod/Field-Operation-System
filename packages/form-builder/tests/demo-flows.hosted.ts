import { expect, test } from '@playwright/test';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { loadHostedEnvironment, repositoryRoot } from './hosted-environment';

const env = loadHostedEnvironment();
const runId = randomUUID().replaceAll('-', '');
const organizationId = randomUUID();
const email = `demo-${runId}@example.com`;
const password = randomBytes(32).toString('base64url');
const screenshots = path.join(repositoryRoot, 'docs/demo/screenshots');
const projectUrl = env.NEXT_PUBLIC_SUPABASE_URL.replace(/\/$/, '');
const managementUrl = `https://api.supabase.com/v1/projects/${env.SUPABASE_PROJECT_REF}/database/query`;
let userId = '';

async function hostedRequest(url: string, init: RequestInit) {
  const response = await fetch(url, init);
  if (!response.ok) throw new Error(`Hosted fixture request failed with HTTP ${response.status}.`);
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}
async function sql(query: string) {
  return hostedRequest(managementUrl, { method: 'POST', headers: { Authorization: `Bearer ${env.SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, read_only: false }) });
}
async function capture(page: import('@playwright/test').Page, name: string) {
  const target = path.join(screenshots, name);
  if (existsSync(target)) throw new Error(`Refusing to overwrite ${target}`);
  await page.screenshot({ path: target, fullPage: true });
}

test.beforeAll(async () => {
  const user = await hostedRequest(`${projectUrl}/auth/v1/admin/users`, { method: 'POST', headers: { apikey: env.SUPABASE_SECRET_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, email_confirm: true }) });
  userId = user.id;
  await sql(`INSERT INTO public.organizations(id,name,slug) VALUES ('${organizationId}','Demo proof synthetic tenant','demo-${runId}');
    INSERT INTO public.organization_memberships(organization_id,user_id,role_key,status) VALUES ('${organizationId}','${userId}','business_admin','active');`);
  mkdirSync(screenshots, { recursive: true });
});
test.afterAll(async () => {
  try {
    if (userId) await sql(`BEGIN; SET LOCAL session_replication_role = replica;
      DELETE FROM public.form_versions WHERE organization_id='${organizationId}';
      DELETE FROM public.forms WHERE organization_id='${organizationId}';
      DELETE FROM public.organization_memberships WHERE organization_id='${organizationId}';
      DELETE FROM public.organizations WHERE id='${organizationId}'; COMMIT;`);
  } finally {
    if (userId) {
      const response = await fetch(`${projectUrl}/auth/v1/admin/users/${userId}`, { method: 'DELETE', headers: { apikey: env.SUPABASE_SECRET_KEY } });
      if (!response.ok && response.status !== 404) throw new Error(`Demo user cleanup failed with HTTP ${response.status}.`);
    }
  }
});

test('publishes three generic forms and shows their Builder screens in Chrome', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(800);
  await page.getByLabel('Work Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page).toHaveURL(/\/forms$/, { timeout: 45_000 });
  await expect(page.getByRole('heading', { name: 'Form Library' })).toBeVisible();

  for (const [label, endpoint, screenshot] of [
    ['Create expense form', '/api/expense-form', 'expense-builder-chrome.png'],
    ['Create contract form', '/api/contract-form', 'contract-builder-chrome.png'],
  ] as const) {
    const request = page.waitForResponse(response => response.url().endsWith(endpoint) && response.request().method() === 'POST');
    await page.getByRole('button', { name: label }).click();
    const response = await request;
    expect(response.status(), await response.text()).toBe(201);
    await expect(page).toHaveURL(/\/forms\/[0-9a-f-]+\/builder$/, { timeout: 45_000 });
    await expect(page.getByRole('button', { name: 'Form Settings' })).toBeVisible();
    if (label === 'Create contract form') {
      await page.getByRole('button', { name: 'Form Settings' }).click();
      await expect(page.getByText('Versioned PDF template')).toBeVisible();
      await expect(page.getByLabel('Template text')).toHaveValue(/\{\{employee_name\}\}/);
    }
    await capture(page, screenshot);
    await page.goto('/forms');
    await expect(page.getByRole('heading', { name: 'Form Library' })).toBeVisible();
  }

  await page.goto('/payroll');
  await page.getByRole('button', { name: 'Payroll periods' }).click();
  await page.getByRole('checkbox', { name: 'Specify a decimal policy for draft calculations' }).check();
  await page.getByRole('textbox', { name: 'Policy name/version' }).fill('synthetic-demo-policy');
  await page.getByRole('spinbutton', { name: 'Output decimals' }).fill('2');
  await page.getByRole('spinbutton', { name: 'Working digits' }).fill('20');
  await page.getByRole('combobox', { name: 'Rounding mode' }).selectOption('half-even');
  await page.getByRole('combobox', { name: 'Rounding stage' }).selectOption('result');
  const request = page.waitForResponse(response => response.url().endsWith('/api/payroll') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Create and open payroll form' }).click();
  const response = await request;
  expect(response.status(), await response.text()).toBe(201);
  await expect(page).toHaveURL(/\/forms\/[0-9a-f-]+\/builder$/, { timeout: 45_000 });
  await expect(page.getByText('Gross pay preview')).toBeVisible();
  await capture(page, 'payroll-builder-chrome.png');
});
