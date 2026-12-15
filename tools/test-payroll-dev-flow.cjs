/* One-shot end-to-end TEST flow against the isolated development company. No production credentials are printed. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');
const builderRequire = Module.createRequire(path.join(__dirname, '../packages/form-builder/package.json'));
const vite = builderRequire.resolve('vite', { paths: [path.dirname(builderRequire.resolve('vitest/package.json'))] });
const { build } = require(require.resolve('esbuild', { paths: [path.dirname(vite)] }));
const { createClient } = require('../apps/web/node_modules/@supabase/supabase-js');
const Decimal = require('../apps/web/node_modules/decimal.js');

const root = path.resolve(__dirname, '..');
const web = path.join(root, 'apps/web');
const env = Object.fromEntries(fs.readFileSync(path.join(root, '.env'), 'utf8').split(/\r?\n/).flatMap(line => {
  const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
  return match ? [[match[1], match[2].trim().replace(/^['"]|['"]$/g, '')]] : [];
}));
assert.match(process.version, /^v22\./);
assert.equal(new URL(env.NEXT_PUBLIC_SUPABASE_URL).host, `${env.SUPABASE_PROJECT_REF}.supabase.co`);
const secretFile = path.join(os.tmpdir(), 'fieldops-test-payroll-credentials.json');
const { organizationId: org, credentials, members } = JSON.parse(fs.readFileSync(secretFile, 'utf8'));
const writer = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
assert.ok(Array.isArray(members) && members.length === 6, 'Run the TEST seed first.');
const ids = Object.fromEntries(members.map(member => [member.key, member.userId]));
const memberships = Object.fromEntries(members.map(member => [member.key, member.membershipId]));
const people = [
  { key: 'a', membership: memberships.a, basic: '60000', housing: '20000', transport: '10000', paye: '2420.00', net: '80380.00' },
  { key: 'b', membership: memberships.b, basic: '300000', housing: '100000', transport: '50000', paye: '57020.00', net: '356980.00' },
  { key: 'c', membership: memberships.c, basic: '1500000', housing: '600000', transport: '400000', paye: '439833.33', net: '1860166.67' },
];
const policy = { id: 'TEST-NGN-2026', scale: 2, significantDigits: 40, rounding: 'half-even', roundingStage: 'result' };
const zeroReliefs = { pension_employee_actual: '0', nhf_actual: '0', nhis_actual: '0', owner_occupied_mortgage_interest_actual: '0', life_insurance_actual: '0', annual_rent_paid: '0', other_claims_evidence_verified: false, rent_claim_evidence_verified: false };
async function login(key) {
  const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const result = await client.auth.signInWithPassword(credentials[key]);
  if (result.error) throw new Error(`TEST login ${key}: ${result.error.message}`);
  return client;
}
async function bundled() {
  const result = await build({ bundle: true, write: false, platform: 'node', format: 'cjs', tsconfig: path.join(web, 'tsconfig.json'),
    nodePaths: [path.join(web, 'node_modules'), path.join(root, 'packages/form-builder/node_modules')],
    alias: { '@field/form-engine': path.join(root, 'packages/form-engine/src'), '@field/types': path.join(root, 'packages/types/src'), '@': path.join(web, 'src') },
    stdin: { contents: [
      "export { PayrollService } from '@/lib/services/payroll-service';",
      "export { FormService } from '@/lib/services/form-service';",
      "export { SubmissionService } from '@/lib/services/submission-service';",
      "export { PayslipService } from '@/lib/payroll/payslip-service';",
      "export { provisionPayrollInputForm } from '@/lib/payroll/provision-payroll-form';",
      "export { submitPayrollProfileForm } from '@/lib/payroll/submit-payroll-form';",
      "export { SupabasePayrollRepository } from '@/lib/repositories/supabase/supabase-payroll-repository';",
      "export { SupabaseFormRepository } from '@/lib/repositories/supabase/supabase-form-repository';",
      "export { SupabaseSubmissionRepository } from '@/lib/repositories/supabase/supabase-submission-repository';",
      "export { SupabaseMembershipRepository } from '@/lib/repositories/supabase/supabase-membership-repository';",
      "export { SupabaseOrganizationRepository } from '@/lib/repositories/supabase/supabase-organization-repository';",
    ].join('\n'), resolveDir: web, loader: 'ts' },
    plugins: [{ name: 'server-only-stub', setup(buildApi) { buildApi.onResolve({ filter: /^server-only$/ }, () => ({ path: 'stub', namespace: 'qa' })); buildApi.onLoad({ filter: /.*/, namespace: 'qa' }, () => ({ contents: 'export {}', loader: 'js' })); } }] });
  const filename = path.join(web, 'payroll-dev-qa.cjs');
  const mod = new Module(filename, module); mod.filename = filename; mod.paths = Module._nodeModulePaths(web);
  mod._compile(result.outputFiles[0].text, filename);
  return mod.exports;
}
async function rpc(client, name, args) {
  const { data, error } = await client.rpc(name, args);
  if (error) throw new Error(`${name}: ${error.message}`);
  return data;
}
async function approve(stageId, reviewer) {
  return rpc(reviewer, 'decide_approval_stage_for_payroll', { p_organization_id: org, p_stage_instance_id: stageId,
    p_decision: 'approved', p_comment: 'TEST isolated payroll verification' });
}
function check(ok, label) { assert.ok(ok, label); console.log(`PASS ${label}`); }

async function main() {
  const m = await bundled();
  const officer = await login('officer'); const approver = await login('approver');
  const employeeA = await login('a');
  const membership = new m.SupabaseMembershipRepository(officer);
  const payrollRepo = new m.SupabasePayrollRepository(officer, writer);
  const payroll = new m.PayrollService(payrollRepo, membership, new m.SupabaseOrganizationRepository(officer));
  const forms = new m.FormService(new m.SupabaseFormRepository(officer), membership, new m.SupabaseSubmissionRepository(officer));
  const submissions = new m.SubmissionService(new m.SupabaseFormRepository(officer), new m.SupabaseSubmissionRepository(officer), membership);
  const ruleSource = [{ title: 'Nigeria Tax Act 2025', provision: 'Fourth Schedule, First Part, Table 1', url: 'https://nass.gov.ng/documents/download/11249' }];
  const workflow_snapshot = { id: 'TEST-payroll-review', steps: [{ id: 'review', type: 'approval' }] };
  const first_stage = { step_id: 'review', stage_name: 'TEST independent review', assigned_approver_id: ids.approver };
  const common = { jurisdiction: 'NG-TEST-2026', effective_from: '2026-01-01', effective_to: null, eligibility: {},
    calculation_order: 100, rounding_policy: policy, source_references: ruleSource, taxable_components: [], pensionable_components: [], excluded_components: [] };
  const ruleInputs = [
    { ...common, rule_key: 'test_paye_2026', name: 'TEST Nigeria Tax Act 2025 PAYE', category: 'paye', taxable_components: ['basic_salary', 'housing', 'transport'], config: {
      bands: [
        { from: '0', to: '800000', rate_percent: '0' }, { from: '800000', to: '3000000', rate_percent: '15' },
        { from: '3000000', to: '12000000', rate_percent: '18' }, { from: '12000000', to: '25000000', rate_percent: '21' },
        { from: '25000000', to: '50000000', rate_percent: '23' }, { from: '50000000', to: null, rate_percent: '25' },
      ], minimum_wage_exemption_annual: '0', rent_relief_rate_percent: '20', rent_relief_maximum_annual: '500000', withholding_method: 'annualized_current_period',
    } },
    { ...common, rule_key: 'test_pension_2026', name: 'TEST employee pension 8 percent', category: 'pension',
      source_references: [{ title: 'Pension Reform Act 2014', provision: 'Section 4(1)(a) and (b)',
        url: 'https://www.pencom.gov.ng/wp-content/uploads/2017/04/1448643400_PRA_2014.pdf' }],
      pensionable_components: ['basic_salary', 'housing', 'transport'], config: {
      employee_rate_percent: '8', employer_rate_percent: '10', pensionable_component_keys: ['basic_salary', 'housing', 'transport'],
      eligible_employment_categories: ['private_test'], excluded_employment_categories: [], employer_funds_employee: false,
      employer_full_contribution_rate_percent: null, employer_full_minimum_rate_percent: null,
    } },
  ];
  for (const input of ruleInputs) {
    const draft = await payroll.saveStatutoryRule(ids.officer, org, input);
    const submitted = await rpc(writer, 'payroll_phase2_write', { p_action: 'submit_rule_for_approval', p_organization_id: org, p_actor_id: ids.officer,
      p_payload: { rule_id: draft.id, workflow_snapshot, first_stage } });
    await approve(submitted.stage_instance_id, approver);
    check(true, `${input.category} TEST rule independently approved`);
  }
  const provisioned = await m.provisionPayrollInputForm({ actorId: ids.officer, organizationId: org, policy, payroll, forms });
  check(!!provisioned.formId, 'payroll form published through Form Builder');
  for (const person of people) {
    const submitted = await m.submitPayrollProfileForm({ userId: ids.officer, organizationId: org, formId: provisioned.formId,
      fields: { employee_membership_id: person.membership, employee_reference: `TEST-${person.key.toUpperCase()}`,
        effective_from: '2026-01-01', basic_salary: person.basic, housing: person.housing, transport: person.transport,
        other_deductions: '0', reviewed: true }, forms, submissions, payroll });
    check(!!submitted.submission.id && submitted.payrollProfile.membership_id === person.membership,
      `Test ${person.key.toUpperCase()} submitted form and linked payroll profile`);
  }
  let period = await payroll.createPeriod(ids.officer, org, '2026-01', policy);
  period = await payroll.calculate(ids.officer, org, period.id, period.revision);
  check(period.status === 'calculated', 'TEST payroll calculated from three linked submissions');
  for (const person of people) {
    const pension = new Decimal(person.basic).plus(person.housing).plus(person.transport).times('0.08');
    const input = await payroll.saveStatutoryInput(ids.officer, org, period.id, person.membership, {
      employment_category: 'private_test', tax_jurisdiction: 'NG-TEST-2026', pension_jurisdiction: 'NG-TEST-2026',
      current_reliefs: { ...zeroReliefs, pension_employee_actual: pension.toFixed(2), other_claims_evidence_verified: true },
      relief_evidence_reference: `TEST verified pension evidence ${person.key}`,
      opening_ytd: { gross_emoluments: '0', paye_withheld: '0', reliefs: zeroReliefs, source_period_id: null,
        opening_evidence_reference: `TEST independently verified zero opening YTD ${person.key}` },
    });
    await payroll.verifyStatutoryInput(ids.approver, org, period.id, input.id);
    check(true, `Test ${person.key.toUpperCase()} statutory input independently verified`);
  }
  period = await payroll.assessStatutory(ids.officer, org, period.id, period.revision);
  const details = await payroll.details(ids.officer, org, period.id);
  for (const person of people) {
    const result = details.results.find(row => row.membership_id === person.membership);
    assert.equal(result?.breakdown.paye, person.paye);
    assert.equal(result?.breakdown.net_pay, person.net);
    check(true, `Test ${person.key.toUpperCase()} PAYE ${person.paye}, net ${person.net}`);
  }
  const review = await rpc(writer, 'payroll_phase2_write', { p_action: 'submit_period_for_approval', p_organization_id: org, p_actor_id: ids.officer,
    p_payload: { period_id: period.id, expected_revision: period.revision, workflow_snapshot, first_stage } });
  await approve(review.stage_instance_id, approver);
  period = (await payroll.details(ids.officer, org, period.id)).period;
  check(period.status === 'approved', 'shared payroll approval completed');
  await payroll.authorizePayment(ids.approver, org, period.id, period.revision, period.totals.net_pay);
  period = await payroll.finalize(ids.finalizer, org, period.id, period.revision, period.totals.net_pay);
  check(period.status === 'finalized', 'independent payment authorization and finalization completed');
  const payslips = new m.PayslipService(payrollRepo, membership);
  for (const person of people) {
    const pdf = await payslips.generate(ids[person.key], org, period.id, person.membership);
    check(Buffer.from(pdf).subarray(0, 4).toString() === '%PDF' && Buffer.from(pdf).toString('latin1').includes('TEST - NOT FOR PAYMENT'),
      `Test ${person.key.toUpperCase()} finalized payslip PDF generated with TEST label`);
  }
  await assert.rejects(() => payslips.generate(ids.a, org, period.id, people[1].membership), /PAYROLL_FORBIDDEN/);
  check(true, 'Test A cannot open Test B payslip');
  console.log(`PASS complete submit -> approve -> finalize -> payslip flow on Node ${process.version}`);
}
main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
