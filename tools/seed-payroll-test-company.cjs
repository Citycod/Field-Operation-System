const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { createClient } = require('../apps/web/node_modules/@supabase/supabase-js');

const env = Object.fromEntries(fs.readFileSync(path.resolve(__dirname, '../.env'), 'utf8').split(/\r?\n/).flatMap(line => {
  const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
  return match ? [[match[1], match[2].trim().replace(/^['"]|['"]$/g, '')]] : [];
}));
if (!env.SUPABASE_PROJECT_REF || new URL(env.NEXT_PUBLIC_SUPABASE_URL).host !== `${env.SUPABASE_PROJECT_REF}.supabase.co` || !env.SUPABASE_SERVICE_ROLE_KEY) throw new Error('Development project settings do not match.');
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const runId = process.env.PAYROLL_TEST_RUN_ID || 'isolated';
if (!/^[a-z0-9]{3,16}$/.test(runId)) throw new Error('PAYROLL_TEST_RUN_ID must be 3–16 lowercase letters or digits.');
const slug = `test-payroll-2026-${runId}`;
const people = [
  ['officer', 'TEST Payroll Officer', 'business_admin'],
  ['approver', 'TEST Payroll Approver', 'business_admin'],
  ['finalizer', 'TEST Payroll Finalizer', 'business_admin'],
  ['a', 'Test A', 'employee'], ['b', 'Test B', 'employee'], ['c', 'Test C', 'employee'],
];
async function checked(query, label) {
  const result = await query;
  if (result.error) throw new Error(`${label}: ${result.error.message}`);
  return result.data;
}
(async () => {
  let org = await checked(db.from('organizations').select('id,name,slug').eq('slug', slug).maybeSingle(), 'Find TEST company');
  if (!org) org = await checked(db.from('organizations').insert({ name: 'TEST Payroll 2026 Isolated', slug, status: 'active' }).select('id,name,slug').single(), 'Create TEST company');
  if (org.name !== 'TEST Payroll 2026 Isolated') throw new Error('Existing slug belongs to a different company.');
  const members = [];
  const credentials = {};
  for (const [key, name, role] of people) {
    const email = runId === 'isolated' ? `test-payroll-2026-${key}@example.invalid` : `test-payroll-2026-${runId}-${key}@example.invalid`;
    const users = await db.auth.admin.listUsers({ page: 1, perPage: 1000 });
    if (users.error) throw users.error;
    let user = users.data.users.find(item => item.email === email);
    if (!user) {
      const created = await db.auth.admin.createUser({ email, email_confirm: true, user_metadata: { display_name: name, first_name: name.split(' ')[0], last_name: name.split(' ').slice(1).join(' ') } });
      if (created.error) throw new Error(`Create ${name}: ${created.error.message}`);
      user = created.data.user;
    }
    const password = crypto.randomBytes(32).toString('base64url');
    const updated = await db.auth.admin.updateUserById(user.id, { password });
    if (updated.error) throw new Error(`Prepare TEST login ${name}: ${updated.error.message}`);
    credentials[key] = { email, password };
    let member = await checked(db.from('organization_memberships').select('id,organization_id,user_id,role_key').eq('organization_id', org.id).eq('user_id', user.id).maybeSingle(), `Find ${name}`);
    if (!member) member = await checked(db.from('organization_memberships').insert({ organization_id: org.id, user_id: user.id, role_key: role, status: 'active' }).select('id,organization_id,user_id,role_key').single(), `Add ${name}`);
    if (member.role_key !== role) throw new Error(`${name} has an unexpected role.`);
    members.push({ key, userId: user.id, membershipId: member.id });
  }
  const credentialsPath = path.join(os.tmpdir(), 'fieldops-test-payroll-credentials.json');
  fs.writeFileSync(credentialsPath, JSON.stringify({ organizationId: org.id, credentials, members }), { mode: 0o600 });
  console.log(`TEST_CREDENTIALS_FILE=${credentialsPath}`);
  console.log(JSON.stringify({ company: org, members }, null, 2));
})().catch(error => { console.error(error.message); process.exitCode = 1; });
