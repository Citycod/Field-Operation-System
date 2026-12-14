/* Disposable local integration only: real service/repository, PostgreSQL and PostgREST. */
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const Module = require('node:module');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const web = path.join(root, 'apps/web');
const webRequire = Module.createRequire(path.join(web, 'package.json'));
const builderRequire = Module.createRequire(path.join(root, 'packages/form-builder/package.json'));
const vite = builderRequire.resolve('vite', { paths: [path.dirname(builderRequire.resolve('vitest/package.json'))] });
const { build } = require(require.resolve('esbuild', { paths: [path.dirname(vite)] }));
const { createClient } = webRequire('@supabase/supabase-js');
const org = '13000000-0000-4000-a000-000000000001';
const maker = '23000000-0000-4000-a000-000000000001';
const reviewer = '23000000-0000-4000-a000-000000000002';
const employee = '33000000-0000-4000-a000-000000000003';
const policy = { id: 'synthetic', scale: 2, significantDigits: 40, rounding: 'half-even', roundingStage: 'result' };
const reliefs = { pension_employee_actual: '0', nhf_actual: '0', nhis_actual: '0', owner_occupied_mortgage_interest_actual: '0', life_insurance_actual: '0', annual_rent_paid: '0', other_claims_evidence_verified: false, rent_claim_evidence_verified: false };

function jwt(role, sub) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const base = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ role, ...(sub ? { sub } : {}), aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })}`;
  return `${base}.${crypto.createHmac('sha256', process.env.PAYROLL_QA_JWT_SECRET).update(base).digest('base64url')}`;
}
function client(url, role, sub) {
  const token = jwt(role, sub);
  return createClient(url, token, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { autoRefreshToken: false, persistSession: false } });
}
async function bundle() {
  const compiled = await build({ bundle: true, write: false, platform: 'node', format: 'cjs', tsconfig: path.join(web, 'tsconfig.json'),
    nodePaths: [path.join(web, 'node_modules'), path.join(root, 'packages/form-builder/node_modules')],
    alias: { '@field/form-engine': path.join(root, 'packages/form-engine/src'), '@field/types': path.join(root, 'packages/types/src'), '@': path.join(web, 'src') },
    stdin: { contents: "export { PayrollService } from '@/lib/services/payroll-service'; export { SupabasePayrollRepository } from '@/lib/repositories/supabase/supabase-payroll-repository';", resolveDir: web, loader: 'ts' },
    plugins: [{ name: 'server-only-stub', setup(b) { b.onResolve({ filter: /^server-only$/ }, () => ({ path: 'stub', namespace: 'qa' })); b.onLoad({ filter: /.*/, namespace: 'qa' }, () => ({ contents: 'export {}', loader: 'js' })); } }] });
  const filename = path.join(web, 'payroll-postgrest-qa.cjs');
  const mod = new Module(filename, module); mod.filename = filename; mod.paths = Module._nodeModulePaths(web); mod._compile(compiled.outputFiles[0].text, filename);
  return mod.exports;
}

async function main() {
  assert.match(process.version, /^v22\./);
  assert.match(process.env.PAYROLL_QA_URL || '', /^http:\/\/127\.0\.0\.1:\d+$/);
  const { PayrollService, SupabasePayrollRepository } = await bundle();
  const upstream = process.env.PAYROLL_QA_URL;
  const proxy = http.createServer(async (request, response) => {
    try {
      const chunks = []; for await (const chunk of request) chunks.push(chunk);
      const headers = { ...request.headers }; delete headers.host; delete headers.connection;
      const target = upstream + request.url.replace(/^\/rest\/v1(?=\/|\?|$)/, '');
      const result = await fetch(target, { method: request.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined });
      response.writeHead(result.status, Object.fromEntries([...result.headers].filter(([key]) => !['connection', 'transfer-encoding', 'content-length'].includes(key))));
      response.end(Buffer.from(await result.arrayBuffer()));
    } catch (error) { response.writeHead(502); response.end(error.message); }
  });
  let checks = 0;
  const check = (condition, description) => { assert.ok(condition, description); checks++; console.log(`PASS ${description}`); };
  try {
    await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${proxy.address().port}`;
    const reader = client(url, 'authenticated', maker);
    const employeeReader = client(url, 'authenticated', '23000000-0000-4000-a000-000000000003');
    const writer = client(url, 'service_role', null);
    const originalRpc = writer.rpc.bind(writer);
    writer.rpc = async (...args) => {
      const result = await originalRpc(...args);
      if (result.error) console.error(`RPC ${args[0]}: ${result.error.code || ''} ${result.error.message}`);
      return result;
    };
    const repository = new SupabasePayrollRepository(reader, writer);
    const memberships = {
      async findUserMembershipInOrg(userId, organizationId) {
        const { data, error } = await writer.from('organization_memberships').select('*').eq('organization_id', organizationId).eq('user_id', userId).maybeSingle();
        if (error) throw error; return data;
      },
      async getRoster(organizationId) {
        const { data, error } = await reader.rpc('get_organization_members_roster', { p_organization_id: organizationId });
        if (error) throw error; return data;
      },
    };
    const organizations = { async getById(organizationId) {
      const { data, error } = await writer.from('organizations').select('*').eq('id', organizationId).maybeSingle();
      if (error) throw error; return data;
    } };
    const service = new PayrollService(repository, memberships, organizations);
    const profile = await service.saveProfile(maker, org, { membership_id: employee, employee_reference: 'EMP-QA-001', employment_status: 'employed', department: null, designation: null, salary_structure: 'synthetic', frequency: 'monthly', effective_from: '2026-01-01', eligible: true, basic_salary: '100.00', allowances: [], deductions: [], employer_contributions: [] });
    check(profile.organization_id === org && profile.basic_salary === '100.00', 'profile persisted through service and repository');
    const period = await service.createPeriod(maker, org, '2026-01', policy);
    check(period.status === 'draft' && period.revision === 0, 'monthly period persisted');
    const draft = await service.calculate(maker, org, period.id, 0);
    check(draft.status === 'calculated' && draft.revision === 1, 'draft calculation persisted');
    const draftDetails = await service.details(maker, org, period.id);
    check(draftDetails.results.length === 1 && draftDetails.results[0].breakdown.gross === '100.00', 'draft employee result read from database');
    const input = await service.saveStatutoryInput(maker, org, period.id, employee, { employment_category: 'synthetic', tax_jurisdiction: 'NG-TEST', pension_jurisdiction: 'NG-TEST', current_reliefs: reliefs, relief_evidence_reference: 'synthetic evidence', opening_ytd: { gross_emoluments: '0', paye_withheld: '0', reliefs, source_period_id: null, opening_evidence_reference: 'synthetic opening evidence' } });
    check(input.status === 'draft' && input.draft_snapshot_hash === draft.snapshot_hash, 'statutory input version persisted against draft hash');
    const verified = await service.verifyStatutoryInput(reviewer, org, period.id, input.id);
    check(verified.status === 'verified' && verified.verified_by === reviewer, 'independent verification persisted');
    const assessed = await service.assessStatutory(maker, org, period.id, draft.revision);
    check(assessed.statutory_status === 'calculated' && assessed.revision === 2 && assessed.totals.net_pay === '100.00', 'statutory assessment atomically persisted');
    const details = await service.details(maker, org, period.id);
    check(details.results.length === 1 && details.results[0].breakdown.net_pay === '100.00' && details.results[0].input_snapshot.statutory_inputs.input_record_id === input.id, 'statutory result and verified input linkage read back');
    const approval = await writer.rpc('payroll_phase2_write', { p_action: 'submit_period_for_approval', p_organization_id: org, p_actor_id: maker, p_payload: { period_id: period.id, expected_revision: assessed.revision, workflow_snapshot: { id: 'synthetic_integration', steps: [{ id: 'review', type: 'approval' }] }, first_stage: { step_id: 'review', stage_name: 'Review', assigned_approver_id: reviewer } } });
    if (approval.error) throw approval.error;
    const reviewed = await service.details(maker, org, period.id);
    check(reviewed.period.status === 'under_review' && !!reviewed.period.approval_instance_id, 'shared approval workflow linked to assessed payroll');
    const hidden = await employeeReader.from('payroll_statutory_inputs').select('id').eq('organization_id', org);
    if (hidden.error) throw hidden.error;
    check(hidden.data.length === 0, 'employee RLS cannot read statutory inputs');
    const denied = await reader.rpc('payroll_phase3_write', { p_action: 'save_input', p_organization_id: org, p_actor_id: maker, p_payload: {} });
    check(!!denied.error, 'authenticated client cannot invoke service role statutory writer');
    console.log(`Payroll service + PostgREST + PostgreSQL: ${checks} checks passed under ${process.version}.`);
  } finally { await new Promise(resolve => proxy.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
