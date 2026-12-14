/* Synthetic local QA only. Actual page, API route and payroll service; in-memory
 * repository/session fixtures. No Next server, credentials or hosted database. */
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const Module = require('node:module');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const root = path.resolve(__dirname, '..');
// Browser smoke checks are read-only with respect to QA artifacts by default.
// An explicit capture writes into a new run directory and never replaces existing evidence.
const captureScreenshots = process.argv.includes('--capture-screenshots');
const screenshotOutput = captureScreenshots ? path.join(root, 'docs/payroll/qa/runs', randomUUID()) : null;
const web = path.join(root, 'apps/web');
const webRequire = Module.createRequire(path.join(web, 'package.json'));
const builderRequire = Module.createRequire(path.join(root, 'packages/form-builder/package.json'));
const { chromium } = builderRequire('@playwright/test');
const vite = builderRequire.resolve('vite', { paths: [path.dirname(builderRequire.resolve('vitest/package.json'))] });
const { build } = require(require.resolve('esbuild', { paths: [path.dirname(vite)] }));
const org = '10000000-0000-4000-a000-000000000001';
const actor = '20000000-0000-4000-a000-000000000001';
const reviewer = '20000000-0000-4000-a000-000000000004';
const employee = '30000000-0000-4000-a000-000000000002';
const roster = [{ membership_id: employee, organization_id: org, user_id: '20000000-0000-4000-a000-000000000002', role_key: 'employee', status: 'active', email: 'synthetic@invalid.test', first_name: 'Synthetic', last_name: 'Employee' }];
const copy = value => structuredClone(value);
class Repository {
  constructor() { this.profiles = []; this.periods = []; this.results = []; this.inputs = []; this.rules = []; }
  async listCompensation(id) { return copy(this.profiles.filter(p => p.organization_id === id)); }
  async listPeriods(id) { return copy(this.periods.filter(p => p.organization_id === id)); }
  async getPeriod(id, period) { return copy(this.periods.find(p => p.organization_id === id && p.id === period) ?? null); }
  async listResults(id, period) { return copy(this.results.filter(r => r.organization_id === id && r.period_id === period)); }
  async listStatutoryRules() { return copy(this.rules); }
  async listStatutoryInputs(id, period) { return copy(this.inputs.filter(row => row.organization_id === id && row.period_id === period)); }
  async listApprovedYtdSources() { return []; }
  async saveStatutoryInput(id, user, periodId, membershipId, input) {
    const period = this.periods.find(row => row.organization_id === id && row.id === periodId);
    const row = { id: randomUUID(), organization_id: id, period_id: periodId, membership_id: membershipId,
      version: this.inputs.filter(item => item.period_id === periodId && item.membership_id === membershipId).length + 1,
      draft_snapshot_hash: period.snapshot_hash, input: copy(input), status: 'draft', created_by: user, verified_by: null, created_at: new Date().toISOString(), verified_at: null };
    this.inputs.push(row); return copy(row);
  }
  async verifyStatutoryInput(id, user, inputId) {
    const row = this.inputs.find(item => item.organization_id === id && item.id === inputId);
    if (!row || row.created_by === user || row.status !== 'draft') throw Error('PAYROLL_FORBIDDEN');
    row.status = 'verified'; row.verified_by = user; row.verified_at = new Date().toISOString(); return copy(row);
  }
  async commitStatutoryCalculation(id, user, source, ids, inputIds, calculation) {
    const period = this.current(id, source);
    if (period.statutory_status !== 'not_assessed') throw Error('PAYROLL_NOT_READY');
    this.results = [...this.results.filter(row => row.period_id !== period.id), ...calculation.results.map(row => ({ ...copy(row), id: randomUUID(), organization_id: id, period_id: period.id, created_at: new Date().toISOString() }))];
    Object.assign(period, { statutory_status: 'calculated', statutory_rule_versions: copy(calculation.rule_versions), revision: period.revision + 1,
      calculation_definition: copy(calculation.definition), totals: copy(calculation.totals), snapshot_hash: calculation.snapshot_hash, calculated_by: user, calculated_at: new Date().toISOString() });
    return copy(period);
  }
  async saveCompensation(id, user, profile) {
    if (this.profiles.some(p => p.organization_id === id && p.membership_id === profile.membership_id && p.effective_from === profile.effective_from)) throw Error('PAYROLL_DUPLICATE');
    const row = { ...copy(profile), version: this.profiles.filter(p => p.membership_id === profile.membership_id).length + 1, id: randomUUID(), organization_id: id, created_by: user, created_at: new Date().toISOString() };
    this.profiles.push(row); return copy(row);
  }
  async createPeriod(id, user, starts_on, ends_on, policy) {
    if (this.periods.some(p => p.organization_id === id && p.starts_on === starts_on)) throw Error('PAYROLL_DUPLICATE');
    const period = { id: randomUUID(), organization_id: id, starts_on, ends_on, frequency: 'monthly', currency: 'NGN', status: 'draft', revision: 0, decimal_policy: copy(policy), calculation_definition: null, totals: null, snapshot_hash: null, statutory_status: 'not_assessed', created_by: user, calculated_by: null, created_at: new Date().toISOString(), calculated_at: null };
    this.periods.push(period); return copy(period);
  }
  current(id, source) { const period = this.periods.find(p => p.organization_id === id && p.id === source.id); if (!period || period.revision !== source.revision) throw Error('PAYROLL_CONFLICT'); return period; }
  async configurePeriod(id, user, source, policy) {
    const period = this.current(id, source); this.results = this.results.filter(r => r.period_id !== period.id);
    Object.assign(period, { decimal_policy: copy(policy), status: 'draft', revision: period.revision + 1, totals: null, snapshot_hash: null, calculation_definition: null, calculated_by: null, calculated_at: null }); return copy(period);
  }
  async commitCalculation(id, user, source, ids, calculation) {
    const period = this.current(id, source);
    this.results = [...this.results.filter(r => r.period_id !== period.id), ...calculation.results.map(r => ({ ...copy(r), id: randomUUID(), organization_id: id, period_id: period.id, created_at: new Date().toISOString() }))];
    Object.assign(period, { status: 'calculated', revision: period.revision + 1, totals: copy(calculation.totals), snapshot_hash: calculation.snapshot_hash, calculation_definition: copy(calculation.definition), calculated_by: user, calculated_at: new Date().toISOString() }); return copy(period);
  }
}
async function main() {
  const options = { bundle: true, write: false, jsx: 'automatic', tsconfig: path.join(web, 'tsconfig.json'), nodePaths: [path.join(web, 'node_modules'), path.join(root, 'packages/form-builder/node_modules')], alias: { '@field/form-engine': path.join(root, 'packages/form-engine/src'), '@field/types': path.join(root, 'packages/types/src'), '@': path.join(web, 'src') }, define: { 'process.env.NODE_ENV': '"development"' } };
  const serverBundle = await build({ ...options, platform: 'node', format: 'cjs', stdin: { contents: "export { PayrollService } from '@/lib/services/payroll-service'; export { GET, POST } from '@/app/api/payroll/route';", resolveDir: web, loader: 'ts' }, external: [webRequire.resolve('next/server')], alias: { ...options.alias, 'next/server': webRequire.resolve('next/server') }, plugins: [{ name: 'synthetic-session', setup(build) { build.onResolve({ filter: /server-payroll-service$/ }, () => ({ path: 'session', namespace: 'qa' })); build.onLoad({ filter: /.*/, namespace: 'qa' }, () => ({ contents: 'export async function authenticatedPayrollService(){return {userId:globalThis.__payrollQaActor,service:globalThis.__payrollQaService}};export const authenticatedPayrollReadService=authenticatedPayrollService;', loader: 'js' })); } }] });
  const filename = path.join(web, 'payroll-qa.cjs');
  const compiled = new Module(filename, module); compiled.filename = filename; compiled.paths = Module._nodeModulePaths(web); compiled._compile(serverBundle.outputFiles[0].text, filename);
  const { PayrollService, GET, POST } = compiled.exports;
  const repository = new Repository();
  globalThis.__payrollQaActor = actor;
  globalThis.__payrollQaService = new PayrollService(repository, {
    async findUserMembershipInOrg(user, id) { return [actor, reviewer].includes(user) && id === org ? { id: user, user_id: user, organization_id: org, status: 'active', role_key: user === actor ? 'business_admin' : 'super_admin' } : null; },
    async getRoster() { return copy(roster); },
  }, { async getById(id) { return id === org ? { id: org, name: 'Synthetic employer', status: 'active' } : null; } });
  const clientBundle = await build({ ...options, platform: 'browser', format: 'iife', stdin: { contents: "import React from 'react';import{createRoot}from'react-dom/client';import Page from '@/app/(platform)/payroll/page';createRoot(document.getElementById('root')).render(<Page/>);", resolveDir: web, loader: 'tsx' }, plugins: [{ name: 'synthetic-auth-context', setup(build) { build.onResolve({ filter: /auth-context$/ }, () => ({ path: 'auth', namespace: 'qa' })); build.onLoad({ filter: /.*/, namespace: 'qa' }, () => ({ contents: `import{useState,useEffect}from'react';export function useAuth(){const[role,setRole]=useState('business_admin');useEffect(()=>{const fn=e=>setRole(e.detail);window.addEventListener('qa-role',fn);return()=>window.removeEventListener('qa-role',fn)},[]);return{activeOrganization:{id:${JSON.stringify(org)},name:'Synthetic employer'},currentRole:role,isLoading:false}}`, resolveDir: web, loader: 'js' })); } }] });
  const css = await webRequire('postcss')([webRequire('tailwindcss')({ content: [path.join(web, 'src/app/(platform)/payroll/page.tsx')], theme: { extend: {} }, plugins: [] })]).process('@tailwind base;@tailwind components;@tailwind utilities;', { from: undefined });
  const { NextRequest } = webRequire('next/server');
  const server = http.createServer(async (request, response) => {
    try {
      if (request.url === '/app.js') { response.setHeader('Content-Type', 'text/javascript'); return response.end(clientBundle.outputFiles[0].text); }
      if (request.url === '/app.css') { response.setHeader('Content-Type', 'text/css'); return response.end(css.css); }
      if (request.url.startsWith('/api/payroll')) {
        const chunks = []; for await (const chunk of request) chunks.push(chunk);
        const req = new NextRequest(`http://127.0.0.1:${server.address().port}${request.url}`, { method: request.method, headers: { 'Content-Type': 'application/json' }, ...(request.method === 'POST' ? { body: Buffer.concat(chunks) } : {}) });
        const result = await (request.method === 'POST' ? POST(req) : GET(req)); response.statusCode = result.status; result.headers.forEach((value, key) => response.setHeader(key, value)); return response.end(Buffer.from(await result.arrayBuffer()));
      }
      response.setHeader('Content-Type', 'text/html'); response.end('<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body style="padding:16px;background:#f8fafc"><div id="root"></div><script src="/app.js"></script></body></html>');
    } catch (error) { response.statusCode = 500; response.end(JSON.stringify({ error: error.message })); }
  });
  let browser; let checks = 0; const check = (actual, expected) => { assert.deepEqual(actual, expected); checks++; };
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1050 } }); page.setDefaultTimeout(10000); const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.getByLabel('Existing member').selectOption(employee);
    for (const [label, value] of [['Employee reference', 'EMP-QA-001'], ['Salary structure', 'synthetic-fixed-v1'], ['Effective from', '2026-01-01'], ['Basic salary (NGN)', '100000.10']]) await page.getByLabel(label, { exact: true }).fill(value);
    await page.getByRole('combobox', { name: /^Employment status/ }).selectOption('employed'); await page.getByLabel('Eligible for payroll').check();
    for (const [button, group, key, label, amount] of [['Add allowances', 'Allowances', 'travel', 'Travel', '10000.20'], ['Add employee deductions', 'Employee deductions', 'voluntary', 'Voluntary', '5000.05'], ['Add employer contributions', 'Employer contributions', 'benefit', 'Benefit', '2000.07']]) {
      await page.getByRole('button', { name: button, exact: true }).click();
      await page.getByLabel(`${group} 1 key`, { exact: true }).fill(key); await page.getByLabel(`${group} 1 label`, { exact: true }).fill(label); await page.getByLabel(`${group} 1 amount`, { exact: true }).fill(amount);
    }
    await page.getByLabel('Draft taxable treatment').nth(0).selectOption('ordinary'); await page.getByLabel('Draft taxable treatment').nth(1).selectOption('exclude_from_draft_taxable');
    await page.getByRole('button', { name: 'Save compensation version', exact: true }).click(); await page.getByText(/Effective-dated compensation saved/).waitFor();
    check(repository.profiles.length, 1); check(repository.profiles[0].basic_salary, '100000.10');
    await page.getByRole('button', { name: 'Payroll periods', exact: true }).click(); await page.getByLabel('Month', { exact: true }).fill('2026-01');
    await page.getByLabel('Specify a decimal policy for draft calculations').check();
    for (const [label, value] of [['Policy name/version', 'synthetic-v1'], ['Output decimals', '2'], ['Working digits', '40']]) await page.getByLabel(label, { exact: true }).fill(value);
    await page.getByRole('combobox', { name: /^Rounding mode/ }).selectOption('half-even'); await page.getByRole('combobox', { name: /^Rounding stage/ }).selectOption('result');
    await page.getByRole('button', { name: 'Create draft period', exact: true }).click(); await page.getByText('Monthly payroll period created.').waitFor();
    await page.getByRole('button', { name: 'Calculate draft', exact: true }).click(); await page.getByText(/Draft results calculated on the server/).waitFor();
    check(repository.results.length, 1); check(repository.periods[0].totals.gross, '110000.30'); check(repository.results[0].breakdown.draft_net, '105000.25'); check(repository.results[0].breakdown.draft_taxable, '105000.25'); check(repository.results[0].breakdown.employer_cost, '112000.37');
    await page.getByRole('button', { name: 'View breakdown', exact: true }).click(); await page.getByRole('heading', { name: /Draft employee breakdown/ }).waitFor();
    check(await page.getByRole('cell', { name: '105000.25', exact: true }).count(), 3);
    const tamper = await page.evaluate(async ({ organizationId, periodId, revision }) => {
      const response = await fetch('/api/payroll', { method: 'POST', body: JSON.stringify({ action: 'calculate', organizationId, periodId, revision, userId: 'forged', totals: { gross: '999' }, results: [] }) }); return { status: response.status, body: await response.json() };
    }, { organizationId: org, periodId: repository.periods[0].id, revision: repository.periods[0].revision });
    check(tamper.status, 200); check(tamper.body.totals.gross, '110000.30');
    const finalize = await page.evaluate(async ({ organizationId, periodId }) => { const response = await fetch('/api/payroll', { method: 'POST', body: JSON.stringify({ action: 'finalized', organizationId, periodId }) }); return response.status; }, { organizationId: org, periodId: repository.periods[0].id }); check(finalize, 422);
    await page.reload(); await page.getByLabel('Existing member').selectOption(employee); check(await page.getByLabel('Basic salary (NGN)', { exact: true }).inputValue(), '100000.10');
    await page.getByRole('button', { name: 'Payroll periods', exact: true }).click(); await page.getByRole('button', { name: 'Configure policy', exact: true }).click(); await page.getByLabel('Policy name/version', { exact: true }).fill('synthetic-v2');
    await page.getByRole('button', { name: 'Save policy and invalidate draft results', exact: true }).click(); await page.getByText(/Policy saved/).waitFor(); check(repository.results.length, 0); check(repository.periods[0].status, 'draft');
    await page.getByRole('button', { name: 'Calculate draft', exact: true }).click(); await page.getByText(/Draft results calculated on the server/).waitFor(); await page.getByRole('button', { name: 'View breakdown', exact: true }).click(); await page.getByRole('heading', { name: /Draft employee breakdown/ }).waitFor();
    const approvedBase = { organization_id: org, version: 1, name: 'Synthetic rule', jurisdiction: 'NG-TEST', effective_from: '2026-01-01', effective_to: null,
      status: 'approved', approval_status: 'approved', created_by: actor, approved_by: reviewer, approval_instance_id: randomUUID(),
      source_references: [{ title: 'Synthetic only', url: 'https://example.invalid', provision: 'test' }], rounding_policy: { id: 'synthetic', scale: 2, significantDigits: 40, rounding: 'half-even', roundingStage: 'result' } };
    repository.rules = [
      { ...approvedBase, id: randomUUID(), rule_key: 'synthetic_paye', category: 'paye', taxable_components: ['basic_salary', 'travel'], excluded_components: [], config: { bands: [{ from: '0', to: null, rate_percent: '0' }], minimum_wage_exemption_annual: '0', rent_relief_rate_percent: '0', rent_relief_maximum_annual: '0', withholding_method: 'cumulative_annual_liability' } },
      { ...approvedBase, id: randomUUID(), rule_key: 'synthetic_pension', category: 'pension', taxable_components: [], excluded_components: [], config: { employee_rate_percent: '0', employer_rate_percent: '0', pensionable_component_keys: ['basic_salary', 'travel'], eligible_employment_categories: ['synthetic'], excluded_employment_categories: [], employer_funds_employee: false, employer_full_contribution_rate_percent: null, employer_full_minimum_rate_percent: null } },
    ];
    const zeroReliefs = { pension_employee_actual: '0', nhf_actual: '0', nhis_actual: '0', owner_occupied_mortgage_interest_actual: '0', life_insurance_actual: '0', annual_rent_paid: '0', other_claims_evidence_verified: false, rent_claim_evidence_verified: false };
    const statutoryInput = { employment_category: 'synthetic', tax_jurisdiction: 'NG-TEST', pension_jurisdiction: 'NG-TEST', current_reliefs: zeroReliefs, relief_evidence_reference: 'synthetic evidence', opening_ytd: { gross_emoluments: '0', reliefs: zeroReliefs, paye_withheld: '0', source_period_id: null, opening_evidence_reference: 'synthetic opening evidence' } };
    await page.getByRole('combobox', { name: 'Employee', exact: true }).selectOption(employee);
    await page.getByLabel('Statutory input JSON').fill(JSON.stringify(statutoryInput));
    await page.getByRole('button', { name: 'Save input version' }).click(); await page.getByText(/Employee statutory input version saved/).waitFor(); check(repository.inputs.length, 1);
    await page.getByRole('button', { name: 'View breakdown', exact: true }).click();
    globalThis.__payrollQaActor = reviewer;
    await page.getByRole('button', { name: 'Verify input' }).click(); await page.getByText(/Input verified/).waitFor(); check(repository.inputs[0].verified_by, reviewer);
    globalThis.__payrollQaActor = actor;
    await page.getByRole('button', { name: 'View breakdown', exact: true }).click();
    await page.getByRole('button', { name: 'Assess statutory payroll' }).click(); await page.getByText(/Monthly statutory results calculated/).waitFor();
    check(repository.periods[0].statutory_status, 'calculated'); check(repository.results[0].breakdown.net_pay, '105000.25'); check(repository.results[0].breakdown.paye, '0.00');
    check(repository.results[0].input_snapshot.statutory_inputs.input_record_id, repository.inputs[0].id);
    await page.getByRole('button', { name: 'View breakdown', exact: true }).click(); await page.getByRole('heading', { name: 'Employee statutory breakdown' }).waitFor();
    if (screenshotOutput) {
      fs.mkdirSync(screenshotOutput, { recursive: true });
      await page.screenshot({ path: path.join(screenshotOutput, 'payroll-draft-desktop.png'), fullPage: true });
    }
    await page.setViewportSize({ width: 390, height: 844 }); await page.getByRole('button', { name: 'Payroll profiles', exact: true }).click();
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (screenshotOutput) await page.screenshot({ path: path.join(screenshotOutput, 'payroll-profiles-mobile.png'), fullPage: true });
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('qa-role', { detail: 'employee' }))); await page.getByText(/Payroll is restricted/).waitFor(); check(await page.getByText('100000.10', { exact: true }).count(), 0); check(errors, []);
    console.log(JSON.stringify({ node: process.version, browser: 'Chrome', checks, result: 'PASS', environment: 'synthetic loopback; actual page/API/service; memory repository; fixture session' }));
  } finally { if (browser) await browser.close(); await new Promise(resolve => server.close(resolve)); delete globalThis.__payrollQaService; }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
