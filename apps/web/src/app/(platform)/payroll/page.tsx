'use client';

import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/lib/auth/auth-context';
import { hasPermission } from '@/lib/permissions/permissions';
import { createDefaultFlowWorkflow } from '@field/form-engine';
import type { PayrollCompensationRow, PayrollPeriodRow, PayrollResultRow, PayrollPaymentAuthorizationRow, PayrollStatutoryInputRow, PayrollStatutoryRuleRow } from '@field/types';
import type { PayrollOverview } from '@/lib/payroll/contracts';
import { RecordActivityPanel, StatusPath } from '@/components/submissions/record-view-parts';
import type { RecordActivityEntry } from '@/lib/forms/record-activity';

type ComponentDraft = { key: string; label: string; amount: string; tax_treatment: string };
const groups = ['allowances', 'deductions', 'employer_contributions'] as const;
type Group = typeof groups[number];
const names: Record<Group, string> = { allowances: 'Allowances', deductions: 'Employee deductions', employer_contributions: 'Employer contributions' };
const blank = () => ({ membership_id: '', employee_reference: '', employment_status: '', department: '', designation: '', salary_structure: '', effective_from: '', eligible: false, basic_salary: '', frequency: 'monthly', allowances: [] as ComponentDraft[], deductions: [] as ComponentDraft[], employer_contributions: [] as ComponentDraft[] });
const emptyPolicy = () => ({ id: '', scale: '', significantDigits: '', rounding: '', roundingStage: '' });
const control = 'mt-1 block h-9 w-full rounded border border-slate-300 bg-white px-2 text-sm disabled:bg-slate-100';
const primary = 'rounded bg-blue-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50';
const secondary = 'rounded border border-slate-300 bg-white px-3 py-2 text-sm disabled:opacity-50';

export default function PayrollPage() {
  const { activeOrganization, currentRole, isLoading, user } = useAuth();
  const org = activeOrganization?.id ?? '';
  const context = useRef(org); context.current = org;
  const permitted = hasPermission(currentRole, 'payroll.manage');
  const [data, setData] = useState<(PayrollOverview & { organizationId: string }) | null>(null);
  const [tab, setTab] = useState<'profiles' | 'periods' | 'statutory'>('profiles');
  const [error, setError] = useState(''); const [notice, setNotice] = useState(''); const [busy, setBusy] = useState(false);
  const [profile, setProfile] = useState(blank);
  const [month, setMonth] = useState(''); const [usePolicy, setUsePolicy] = useState(false); const [policy, setPolicy] = useState(emptyPolicy);
  const [editing, setEditing] = useState<PayrollPeriodRow | null>(null);
  const [detail, setDetail] = useState<{ organizationId: string; period: PayrollPeriodRow; results: PayrollResultRow[]; paymentAuthorization: PayrollPaymentAuthorizationRow | null } | null>(null);
  const [activity, setActivity] = useState<RecordActivityEntry[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityError, setActivityError] = useState('');
  const [activityNote, setActivityNote] = useState('');
  const [savingActivity, setSavingActivity] = useState(false);
  const [confirmedNet, setConfirmedNet] = useState('');
  const [finalizationConfirmed, setFinalizationConfirmed] = useState(false);
  const [rules, setRules] = useState<PayrollStatutoryRuleRow[]>([]);
  const [statutoryInputs, setStatutoryInputs] = useState<PayrollStatutoryInputRow[]>([]);
  const [inputMember, setInputMember] = useState('');
  const [inputJson, setInputJson] = useState('');
  const [ruleJson, setRuleJson] = useState('{\n  "rule_key": "paye_2026",\n  "name": "PAYE rule",\n  "jurisdiction": "Nigeria",\n  "category": "paye",\n  "effective_from": "2026-01-01",\n  "effective_to": null,\n  "eligibility": {},\n  "taxable_components": [],\n  "pensionable_components": [],\n  "excluded_components": [],\n  "config": {},\n  "calculation_order": 100,\n  "rounding_policy": {},\n  "source_references": [{ "title": "Official legal source", "url": "https://", "provision": "Section" }]\n}');
  const activeData = data?.organizationId === org ? data : null;
  const activeDetail = detail?.organizationId === org ? detail : null;
  useEffect(() => {
    setProfile(blank()); setEditing(null); setDetail(null); setActivity([]); setActivityNote(''); setActivityError(''); setConfirmedNet(''); setFinalizationConfirmed(false); setStatutoryInputs([]); setInputMember(''); setInputJson(''); setNotice(''); setError(''); setPolicy(emptyPolicy()); setUsePolicy(false); setMonth('');
    if (!org || !permitted || isLoading) return;
    const controller = new AbortController();
    fetch(`/api/payroll?organizationId=${encodeURIComponent(org)}`, { signal: controller.signal, cache: 'no-store' }).then(async response => {
      const result = await response.json(); if (!response.ok) throw new Error(result.error || 'Unable to load payroll.');
      if (context.current === org) setData({ ...result, organizationId: org });
    }).catch(reason => { if (reason.name !== 'AbortError' && context.current === org) setError(reason.message); });
    fetch(`/api/payroll?organizationId=${encodeURIComponent(org)}&statutoryRules=1`, { signal: controller.signal, cache: 'no-store' }).then(async response => {
      const result = await response.json(); if (!response.ok) throw new Error(result.error || 'Unable to load statutory rules.');
      if (context.current === org) setRules(result.rules ?? []);
    }).catch(reason => { if (reason.name !== 'AbortError' && context.current === org) setError(reason.message); });
    return () => controller.abort();
  }, [org, permitted, isLoading]);
  async function refresh(requestOrg: string) {
    const response = await fetch(`/api/payroll?organizationId=${encodeURIComponent(requestOrg)}`, { cache: 'no-store' });
    const result = await response.json(); if (!response.ok) throw new Error(result.error || 'Unable to refresh payroll.');
    if (context.current === requestOrg) setData({ ...result, organizationId: requestOrg });
    const ruleResponse = await fetch(`/api/payroll?organizationId=${encodeURIComponent(requestOrg)}&statutoryRules=1`, { cache: 'no-store' });
    const ruleResult = await ruleResponse.json(); if (!ruleResponse.ok) throw new Error(ruleResult.error || 'Unable to refresh statutory rules.');
    if (context.current === requestOrg) setRules(ruleResult.rules ?? []);
  }
  async function mutate(payload: Record<string, unknown>, success: string) {
    const requestOrg = org; setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch('/api/payroll', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...payload, organizationId: requestOrg }) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error || 'Payroll operation failed.');
      if (context.current === requestOrg) { await refresh(requestOrg); if (context.current !== requestOrg) return; setDetail(null); setStatutoryInputs([]); setNotice(success); return result; }
    } catch (reason) { if (context.current === requestOrg) setError(reason instanceof Error ? reason.message : 'Payroll operation failed.'); }
    finally { setBusy(false); }
  }
  function chooseMember(membership_id: string) {
    const latest = activeData?.compensation.filter(p => p.membership_id === membership_id).sort((a, b) => b.effective_from.localeCompare(a.effective_from) || b.version - a.version)[0];
    setProfile(latest ? { ...blank(), ...latest, membership_id, effective_from: '', department: latest.department ?? '', designation: latest.designation ?? '', allowances: latest.allowances as ComponentDraft[], deductions: latest.deductions as ComponentDraft[], employer_contributions: latest.employer_contributions as ComponentDraft[] } : { ...blank(), membership_id });
  }
  function configure(period: PayrollPeriodRow) {
    setEditing(period); setMonth(period.starts_on.slice(0, 7));
    const p = period.decimal_policy as Record<string, unknown> | null;
    setUsePolicy(Boolean(p));
    setPolicy(p ? { id: String(p.id), scale: String(p.scale), significantDigits: String(p.significantDigits), rounding: String(p.rounding), roundingStage: String(p.roundingStage) } : emptyPolicy());
  }
  async function loadActivity(requestOrg: string, periodId: string) {
    setActivityLoading(true); setActivityError('');
    try {
      const response = await fetch(`/api/payroll/activity?organizationId=${encodeURIComponent(requestOrg)}&periodId=${encodeURIComponent(periodId)}`, { cache: 'no-store' });
      const body = await response.json(); if (!response.ok) throw new Error(body.error || 'Payroll activity is unavailable.');
      if (context.current === requestOrg) setActivity(body.entries ?? []);
    } catch (reason) { if (context.current === requestOrg) setActivityError(reason instanceof Error ? reason.message : 'Payroll activity is unavailable.'); }
    finally { setActivityLoading(false); }
  }
  async function logActivityNote() {
    if (!activeDetail || !activityNote.trim() || savingActivity) return;
    setSavingActivity(true); setActivityError('');
    try {
      const response = await fetch('/api/payroll/activity', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organizationId: org, periodId: activeDetail.period.id, message: activityNote.trim() }) });
      const body = await response.json(); if (!response.ok) throw new Error(body.error || 'Unable to log note.');
      setActivityNote(''); await loadActivity(org, activeDetail.period.id);
    } catch (reason) { setActivityError(reason instanceof Error ? reason.message : 'Unable to log note.'); }
    finally { setSavingActivity(false); }
  }
  async function inspect(period: PayrollPeriodRow) {
    const requestOrg = org; setError(''); setBusy(true);
    try {
      const response = await fetch(`/api/payroll?organizationId=${encodeURIComponent(requestOrg)}&periodId=${encodeURIComponent(period.id)}`, { cache: 'no-store' });
      const result = await response.json(); if (!response.ok) throw new Error(result.error || 'Unable to load results.');
      const inputResponse = await fetch(`/api/payroll?organizationId=${encodeURIComponent(requestOrg)}&periodId=${encodeURIComponent(period.id)}&statutoryInputs=1`, { cache: 'no-store' });
      const inputResult = await inputResponse.json();
      if (!inputResponse.ok && inputResponse.status !== 503) throw new Error(inputResult.error || 'Unable to load statutory inputs.');
      if (context.current === requestOrg) { setDetail({ ...result, organizationId: requestOrg }); setConfirmedNet(''); setFinalizationConfirmed(false); setStatutoryInputs(inputResult.inputs ?? []); void loadActivity(requestOrg, period.id); }
    } catch (reason) { if (context.current === requestOrg) setError(reason instanceof Error ? reason.message : 'Unable to load results.'); }
    finally { setBusy(false); }
  }
  async function submitRule(rule: PayrollStatutoryRuleRow) {
    const workflow = createDefaultFlowWorkflow(`Payroll statutory rule ${rule.rule_key} v${rule.version}`);
    workflow.steps = workflow.steps.map(step => step.type === 'approval' ? { ...step, assignees: [{ type: 'role', value: 'super_admin', label: 'Super Administrator' }] } : step);
    await mutate({ action: 'submit_rule_for_approval', ruleId: rule.id, workflow }, 'Rule submitted to the existing approval workflow. A different active super administrator must review it.');
  }
  async function submitPeriod(period: PayrollPeriodRow) {
    const workflow = createDefaultFlowWorkflow(`Payroll period ${period.starts_on}`);
    workflow.steps = workflow.steps.map(step => step.type === 'approval' ? { ...step, assignees: [{ type: 'role', value: 'super_admin', label: 'Super Administrator' }] } : step);
    await mutate({ action: 'submit_period_for_approval', periodId: period.id, workflow }, 'Payroll period submitted to the existing approval workflow. A different administrator must review it.');
  }
  if (isLoading) return <p role="status">Loading payroll accessâ€¦</p>;
  if (!org) return <p>Select an organization to open payroll.</p>;
  if (!permitted) return <div role="alert" className="border border-slate-200 bg-white p-4">Payroll is restricted to this organizationâ€™s payroll administrators.</div>;
  const members = activeData?.members.filter(m => m.status === 'active' || (m.status === 'disabled' && activeData.compensation.some(p => p.membership_id === m.membership_id))) ?? [];
  const latestProfiles = new Map<string, PayrollCompensationRow>();
  for (const row of activeData?.compensation ?? []) {
    const previous = latestProfiles.get(row.membership_id);
    if (!previous || previous.effective_from < row.effective_from || (previous.effective_from === row.effective_from && previous.version < row.version)) latestProfiles.set(row.membership_id, row);
  }
  return <div className="mx-auto max-w-7xl space-y-4">
    <header className="border-b border-slate-200 pb-3"><h1 className="text-xl font-bold text-slate-900">Payroll</h1><p className="text-sm text-slate-600">{activeOrganization?.name} Â· Monthly payroll foundation Â· NGN</p></header>
    <p className="border-l-4 border-blue-600 bg-blue-50 p-3 text-sm">Draft amounts are estimates until each employee has verified statutory inputs and approved, effective rules. Statutory assessment runs on the server. Finalization requires a separate payment authorization; payslips become available only from finalized records. Payment execution remains separate.</p>
    {error && <div role="alert" className="border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error} <button type="button" className="underline" onClick={() => refresh(org).then(() => setError('')).catch(reason => setError(reason.message))}>Retry loading</button></div>}
    {notice && <p role="status" className="border border-blue-200 p-3 text-sm">{notice}</p>}
    {!activeData && !error && <p role="status">Loading payroll profiles and periodsâ€¦</p>}
    <nav aria-label="Payroll sections" className="flex flex-wrap gap-2"><button type="button" aria-pressed={tab === 'profiles'} onClick={() => setTab('profiles')} className={tab === 'profiles' ? primary : secondary}>Payroll profiles</button><button type="button" aria-pressed={tab === 'periods'} onClick={() => setTab('periods')} className={tab === 'periods' ? primary : secondary}>Payroll periods</button><button type="button" aria-pressed={tab === 'statutory'} onClick={() => setTab('statutory')} className={tab === 'statutory' ? primary : secondary}>Statutory rules</button></nav>
    {activeData && tab === 'statutory' && <>
      <section className="border border-blue-200 bg-blue-50 p-4 text-sm"><h2 className="font-semibold text-blue-900">Statutory calculation approval gate</h2><p className="mt-1 text-blue-900">Rules remain inactive until a different payroll administrator approves them. Monthly assessment also requires independently verified employee inputs and year-to-date evidence. No Nigerian rates are preloaded.</p></section>
      <form className="space-y-3 border border-slate-200 bg-white p-4" onSubmit={async event => { event.preventDefault(); let rule: unknown; try { rule = JSON.parse(ruleJson); } catch { setError('Rule configuration must be valid JSON.'); return; } const saved = await mutate({ action: 'statutory_rule', rule }, 'Versioned statutory rule draft saved with its source references.'); if (saved) setNotice(`Saved rule version ${saved.version}.`); }}>
        <h2 className="font-semibold">Create a versioned rule draft</h2><p className="text-xs text-slate-600">Provide jurisdiction, effective dates, eligibility, component classifications, calculation config, explicit decimal policy and official HTTPS source references. Drafts do not affect payroll.</p>
        <label className="block text-sm">Rule configuration JSON<textarea className="mt-1 min-h-72 w-full rounded border border-slate-300 p-3 font-mono text-xs" spellCheck={false} value={ruleJson} onChange={event => setRuleJson(event.target.value)} /></label>
        <button className={primary} disabled={busy}>Save rule draft</button>
      </form>
      <section className="overflow-x-auto border border-slate-200 bg-white p-4"><h2 className="mb-2 font-semibold">Effective-dated rule versions</h2>{!rules.length ? <p className="text-sm text-slate-500">No statutory rule versions configured.</p> : <table className="w-full text-left text-sm"><thead><tr>{['Rule', 'Jurisdiction', 'Category', 'Effective', 'Status', 'Reviewer', 'Action'].map(label => <th key={label} className="border-b p-2">{label}</th>)}</tr></thead><tbody>{rules.map(rule => <tr key={rule.id}><td className="p-2">{rule.name}<div className="font-mono text-xs text-slate-500">{rule.rule_key} v{rule.version}</div></td><td className="p-2">{rule.jurisdiction}</td><td className="p-2">{rule.category}</td><td className="p-2">{rule.effective_from}{rule.effective_to ? ` â€“ ${rule.effective_to}` : ' onward'}</td><td className="p-2">{rule.approval_status}</td><td className="p-2">{rule.approved_by ? 'Separately approved' : 'â€”'}</td><td className="p-2">{['draft','rejected'].includes(rule.approval_status) && <button type="button" className={secondary} disabled={busy} onClick={() => void submitRule(rule)}>Submit for approval</button>}</td></tr>)}</tbody></table>}</section>
    </>}
    {activeData && tab === 'profiles' && <>
      <form className="space-y-4 border border-slate-200 bg-white p-4" onSubmit={async event => {
        event.preventDefault(); const saved = await mutate({ action: 'profile', profile }, 'Effective-dated compensation saved. Affected draft results were invalidated; finalized history stays protected.'); if (saved) setProfile(blank());
      }}>
        <h2 className="font-semibold">Add compensation version</h2><p className="text-xs text-slate-500">Select an existing member and explicitly declare employment and eligibility. Changes append a new version; choose the effective date carefully.</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="text-sm">Existing member<select className={control} required value={profile.membership_id} onChange={e => chooseMember(e.target.value)}><option value="">Select member</option>{members.map(m => <option key={m.membership_id} value={m.membership_id}>{[m.first_name, m.last_name].filter(Boolean).join(' ') || m.email}</option>)}</select></label>
          {(['employee_reference', 'salary_structure', 'department', 'designation'] as const).map(key => <label className="text-sm" key={key}>{({ employee_reference: 'Employee reference', salary_structure: 'Salary structure', department: 'Department (optional)', designation: 'Designation (optional)' })[key]}<input className={control} maxLength={120} required={key === 'employee_reference' || key === 'salary_structure'} value={profile[key]} onChange={e => setProfile({ ...profile, [key]: e.target.value })} /></label>)}
          <label className="text-sm">Employment status<select className={control} required value={profile.employment_status} onChange={e => setProfile({ ...profile, employment_status: e.target.value, eligible: e.target.value === 'terminated' ? false : profile.eligible })}><option value="">Select status</option><option value="employed">Employed</option><option value="on_leave">On leave</option><option value="terminated">Terminated</option></select></label>
          <label className="text-sm">Effective from<input className={control} type="date" required value={profile.effective_from} onChange={e => setProfile({ ...profile, effective_from: e.target.value })} /></label>
          <label className="text-sm">Basic salary (NGN)<input className={control} inputMode="decimal" required pattern="[0-9]+([.][0-9]+)?" value={profile.basic_salary} onChange={e => setProfile({ ...profile, basic_salary: e.target.value })} /></label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={profile.eligible} disabled={profile.employment_status === 'terminated'} onChange={e => setProfile({ ...profile, eligible: e.target.checked })} />Eligible for payroll</label>
        </div>
        {groups.map(group => <fieldset className="space-y-2 border-t border-slate-100 pt-3" key={group}><legend className="text-sm font-semibold">{names[group]} (fixed monthly amounts)</legend>
          {profile[group].map((component, index) => <div key={index} className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            {(['key', 'label', 'amount'] as const).map(key => <label className="text-xs" key={key}>{names[group]} {index + 1} {key}<input className={control} required value={component[key]} inputMode={key === 'amount' ? 'decimal' : undefined} onChange={e => setProfile({ ...profile, [group]: profile[group].map((c, i) => i === index ? { ...c, [key]: e.target.value } : c) })} /></label>)}
            {group === 'employer_contributions' ? <p className="self-center text-xs text-slate-500">Employer cost only; does not reduce draft net or taxable.</p> : <label className="text-xs">Draft taxable treatment<select className={control} required value={component.tax_treatment} onChange={e => setProfile({ ...profile, [group]: profile[group].map((c, i) => i === index ? { ...c, tax_treatment: e.target.value } : c) })}><option value="">Select treatment</option><option value="ordinary">No taxable exclusion</option><option value="exclude_from_draft_taxable">Subtract from draft taxable</option></select></label>}
            <button type="button" className={secondary} onClick={() => setProfile({ ...profile, [group]: profile[group].filter((_, i) => i !== index) })}>Remove {names[group]} {index + 1}</button>
          </div>)}
          <button type="button" className={secondary} disabled={profile[group].length >= 32} onClick={() => setProfile({ ...profile, [group]: [...profile[group], { key: '', label: '', amount: '', tax_treatment: group === 'employer_contributions' ? 'ordinary' : '' }] })}>Add {names[group].toLowerCase()}</button>
        </fieldset>)}
        <button className={primary} disabled={busy || !members.length}>Save compensation version</button>
      </form>
      <section className="border border-slate-200 bg-white p-4"><h2 className="mb-2 font-semibold">Latest compensation versions</h2>{!latestProfiles.size ? <p className="text-sm text-slate-500">No payroll profiles yet. Existing members are not automatically enrolled.</p> : <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{['Employee reference', 'Status', 'Effective from', 'Basic salary (NGN)', 'Eligibility'].map(h => <th className="border-b p-2" key={h}>{h}</th>)}</tr></thead><tbody>{[...latestProfiles.values()].map(p => <tr key={p.id}><td className="p-2">{p.employee_reference}</td><td className="p-2">{p.employment_status}</td><td className="p-2">{p.effective_from}</td><td className="p-2 text-right tabular-nums font-mono">{p.basic_salary}</td><td className="p-2">{p.eligible ? 'Eligible' : 'Excluded'}</td></tr>)}</tbody></table></div>}</section>
    </>}
    {activeData && tab === 'periods' && <>
      <form className="space-y-3 border border-slate-200 bg-white p-4" onSubmit={async event => {
        event.preventDefault();
        const selectedPolicy = usePolicy ? { ...policy, scale: Number(policy.scale), significantDigits: Number(policy.significantDigits) } : null;
        const saved = await mutate(editing ? { action: 'configure_period', periodId: editing.id, revision: editing.revision, policy: selectedPolicy } : { action: 'period', month, policy: selectedPolicy }, editing ? 'Policy saved. Previous draft results were invalidated.' : 'Monthly payroll period created.');
        if (saved) { setEditing(null); setMonth(''); setPolicy(emptyPolicy()); setUsePolicy(false); }
      }}>
        <h2 className="font-semibold">{editing ? 'Configure period rounding' : 'Create monthly period'}</h2>
        <label className="block max-w-xs text-sm">Month<input className={control} type="month" required disabled={Boolean(editing)} value={month} onChange={e => setMonth(e.target.value)} /></label>
        <label className="flex gap-2 text-sm"><input type="checkbox" checked={usePolicy} onChange={e => setUsePolicy(e.target.checked)} />Specify a decimal policy for draft calculations</label>
        <p className="text-xs text-slate-500">No financial rounding policy is selected automatically. Saving a policy here does not approve Nigerian statutory rules. A period without a policy can be configured later.</p>
        {usePolicy && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="text-sm">Policy name/version<input className={control} required value={policy.id} onChange={e => setPolicy({ ...policy, id: e.target.value })} /></label>
          <label className="text-sm">Output decimals<input className={control} required type="number" min="0" max="20" value={policy.scale} onChange={e => setPolicy({ ...policy, scale: e.target.value })} /></label>
          <label className="text-sm">Working digits<input className={control} required type="number" min="20" max="100" value={policy.significantDigits} onChange={e => setPolicy({ ...policy, significantDigits: e.target.value })} /></label>
          <label className="text-sm">Rounding mode<select className={control} required value={policy.rounding} onChange={e => setPolicy({ ...policy, rounding: e.target.value })}><option value="">Select mode</option>{['half-up', 'half-even', 'down', 'floor', 'ceil'].map(mode => <option key={mode}>{mode}</option>)}</select></label>
          <label className="text-sm">Rounding stage<select className={control} required value={policy.roundingStage} onChange={e => setPolicy({ ...policy, roundingStage: e.target.value })}><option value="">Select stage</option><option value="result">At field result</option><option value="each-operation">Each operation</option></select></label>
        </div>}
        <div className="flex gap-2"><button className={primary} disabled={busy}>{editing ? 'Save policy and invalidate draft results' : 'Create draft period'}</button>{editing && <button className={secondary} type="button" onClick={() => { setEditing(null); setMonth(''); setUsePolicy(false); setPolicy(emptyPolicy()); }}>Cancel</button>}</div>
      </form>
      <section className="border border-slate-200 bg-white p-4 text-sm"><h2 className="font-semibold">Payroll input form</h2>
        <p className="mt-1 text-slate-600">Create a published one-employee form in the Form Builder using the decimal policy entered above. Its tax, pension and net values are TEST FIGURES; the payroll service still verifies statutory rules and approval before finalization.</p>
        <button type="button" className={`${primary} mt-3`} disabled={busy || !usePolicy} onClick={async () => {
          const selectedPolicy = { ...policy, scale: Number(policy.scale), significantDigits: Number(policy.significantDigits) };
          const created = await mutate({ action: 'create_input_form', policy: selectedPolicy }, 'Payroll input form published.');
          if (created?.formId && context.current === org) window.location.assign(`/forms/${encodeURIComponent(created.formId)}/builder`);
        }}>Create and open payroll form</button>
      </section>
      <section className="border border-slate-200 bg-white p-4"><h2 className="mb-2 font-semibold">Payroll periods</h2>{!activeData.periods.length ? <p className="text-sm text-slate-500">No monthly periods yet.</p> : <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{['Period', 'Status', 'Draft gross', 'Draft net', 'Actions'].map(h => <th key={h} className="border-b p-2">{h}</th>)}</tr></thead><tbody>{activeData.periods.map(period => {
        const totals = period.totals as Record<string, string> | null;
        const editable = ['draft', 'calculated'].includes(period.status);
        return <tr key={period.id}><td className="p-2">{period.starts_on} â€“ {period.ends_on}</td><td className="p-2">{period.status} Â· rev {period.revision}</td><td className="p-2 text-right tabular-nums font-mono">{totals?.gross ?? 'â€”'}</td><td className="p-2 text-right tabular-nums font-mono">{totals?.draft_net ?? 'â€”'}</td><td className="flex flex-wrap gap-2 p-2"><button type="button" className={secondary} disabled={busy || !editable} onClick={() => configure(period)}>Configure policy</button><button type="button" className={primary} disabled={busy || !editable || !period.decimal_policy} onClick={() => mutate({ action: 'calculate', periodId: period.id, revision: period.revision }, 'Draft results calculated on the server. Statutory assessment is still required.')}>Calculate draft</button><button type="button" className={secondary} disabled={busy} onClick={() => inspect(period)}>View breakdown</button></td></tr>;
      })}</tbody></table></div>}</section>
      {activeDetail && <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
      <div className="min-w-0 space-y-4">
      <StatusPath steps={['Draft', 'Calculated', 'Under review', 'Approved', 'Finalized']}
        active={Math.max(0, ['draft', 'calculated', 'under_review', 'approved', 'finalized'].indexOf(activeDetail.period.status))} />
      <section className="space-y-3 border border-slate-200 bg-white p-4 text-sm" aria-label="Monthly statutory assessment">
        <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-semibold">Monthly statutory assessment Â· {activeDetail.period.starts_on}</h2><p className="text-slate-600">Status: {activeDetail.period.statutory_status.replaceAll('_', ' ')}. Employee inputs require verification by a different payroll administrator.</p></div><div className="flex flex-wrap gap-2">
          <button type="button" className={primary} disabled={busy || activeDetail.period.status !== 'calculated' || activeDetail.period.statutory_status !== 'not_assessed'} onClick={() => void mutate({ action: 'assess_statutory', periodId: activeDetail.period.id, revision: activeDetail.period.revision }, 'Monthly statutory results calculated and stored on the server.')}>Assess statutory payroll</button>
          <button type="button" className={secondary} disabled={busy || activeDetail.period.status !== 'calculated' || activeDetail.period.statutory_status !== 'calculated'} onClick={() => void submitPeriod(activeDetail.period)}>Submit for review</button>
        </div></div>
        {activeDetail.period.status === 'calculated' && activeDetail.period.statutory_status === 'not_assessed' && <>
          <form className="space-y-2 border-t border-slate-200 pt-3" onSubmit={event => { event.preventDefault(); let parsed: unknown; try { parsed = JSON.parse(inputJson); } catch { setError('Employee statutory input must be valid JSON.'); return; } void mutate({ action: 'statutory_input', periodId: activeDetail.period.id, membershipId: inputMember, input: parsed }, 'Employee statutory input version saved for separate verification.'); }}>
            <h3 className="font-semibold">Add employee statutory input</h3><p className="text-slate-600">Provide employment category, tax and pension jurisdictions, current relief claims with evidence flags, an evidence reference, and a sourced opening YTD balance when no approved in-platform period exists. All money values must be decimal strings.</p>
            <label className="block">Employee<select className={control} required value={inputMember} onChange={event => setInputMember(event.target.value)}><option value="">Select employee</option>{activeDetail.results.map(result => <option key={result.membership_id} value={result.membership_id}>{(result.input_snapshot as { employee?: { name?: string } }).employee?.name ?? result.membership_id}</option>)}</select></label>
            <label className="block">Statutory input JSON<textarea className={`${control} h-36 font-mono`} required value={inputJson} onChange={event => setInputJson(event.target.value)} placeholder='{"employment_category":"...","tax_jurisdiction":"...","pension_jurisdiction":"...","current_reliefs":{...},"relief_evidence_reference":"...","opening_ytd":{...}}' /></label>
            <button className={secondary} disabled={busy}>Save input version</button>
          </form>
          <div className="overflow-x-auto"><table className="w-full text-left"><thead><tr>{['Employee', 'Version', 'Status', 'Verifier', 'Action'].map(label => <th key={label} className="border-b p-2">{label}</th>)}</tr></thead><tbody>{statutoryInputs.map(row => <tr key={row.id}><td className="p-2 text-right tabular-nums font-mono">{row.membership_id}</td><td className="p-2">{row.version}</td><td className="p-2">{row.status}</td><td className="p-2">{row.verified_by ?? 'â€”'}</td><td className="p-2"><button type="button" className={secondary} disabled={busy || row.status !== 'draft'} onClick={() => void mutate({ action: 'verify_statutory_input', periodId: activeDetail.period.id, inputId: row.id }, 'Input verified. Reopen the breakdown to inspect all versions.')}>Verify input</button></td></tr>)}</tbody></table></div>
        </>}
        {activeDetail.period.statutory_status === 'calculated' && <div className="grid grid-cols-2 gap-2 border-t border-slate-200 pt-3 sm:grid-cols-3 lg:grid-cols-6">{(['gross','taxable_gross_current','paye','employee_pension','employer_pension','statutory_deductions','net_pay','employer_cost'] as const).map(key => <div key={key}><div className="text-xs text-slate-500">{key.replaceAll('_',' ')}</div><div className="font-mono">{(activeDetail.period.totals as Record<string, string> | null)?.[key] ?? 'â€”'}</div></div>)}</div>}
      </section>
      {activeDetail && activeDetail.period.statutory_status !== 'calculated' && activeDetail.period.statutory_status !== 'approved' && <section role="status" className="border-l-4 border-blue-600 bg-blue-50 p-3 text-sm text-blue-900"><strong>Payroll review blocked.</strong> This period has {activeDetail.period.statutory_status.replaceAll('_', ' ')} statutory status. Approved rules, verified year-to-date records and employee statutory results are required before review. Draft amounts below are estimates.</section>}
      {activeDetail && <section className="space-y-3 border border-slate-200 bg-white p-4"><h2 className="font-semibold">Draft employee breakdown Â· {activeDetail.period.starts_on}</h2><p className="text-xs text-slate-500">Saved compensation, employee and employer snapshots are retained with these results. Net and taxable amounts are estimates before statutory assessment.</p>{!activeDetail.results.length ? <p>No calculated results.</p> : <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{['Employee', 'Basic', 'Allowances', 'Gross', 'Deductions', 'Employer contributions', 'Draft taxable', 'Draft net'].map(h => <th className="border-b p-2" key={h}>{h}</th>)}</tr></thead><tbody>{activeDetail.results.map(result => {
        const snapshot = result.input_snapshot as { profile: { employee_reference: string }; employee: { name: string } }; const b = result.breakdown as Record<string, string>;
        return <tr key={result.id}><td className="p-2">{snapshot.employee.name}<br /><small>{snapshot.profile.employee_reference}</small></td>{['basic', 'allowances', 'gross', 'deductions', 'employer_contributions', 'draft_taxable', 'draft_net'].map(key => <td className="p-2 text-right tabular-nums font-mono" key={key}>{b[key]}</td>)}</tr>;
      })}</tbody></table></div>}</section>}
      {activeDetail && activeDetail.period.statutory_status === 'calculated' && <section className="overflow-x-auto border border-slate-200 bg-white p-4"><h2 className="mb-2 font-semibold">Employee statutory breakdown</h2><table className="w-full text-left text-sm"><thead><tr>{['Employee', 'PAYE', 'Employee pension', 'Employer pension', 'Total deductions', 'Net pay', 'Employer cost', 'Document'].map(label => <th key={label} className="border-b p-2">{label}</th>)}</tr></thead><tbody>{activeDetail.results.map(result => { const b = result.breakdown as Record<string, string>; const snapshot = result.input_snapshot as { employee?: { name?: string } }; return <tr key={result.id}><td className="p-2">{snapshot.employee?.name ?? result.membership_id}</td>{(['paye','employee_pension','employer_pension','statutory_deductions','net_pay','employer_cost'] as const).map(key => <td className="p-2 text-right tabular-nums font-mono" key={key}>{b[key] ?? 'â€”'}</td>)}<td className="p-2">{activeDetail.period.status === 'finalized' ? <a className="text-blue-700 underline" href={`/api/payroll/payslip?organizationId=${encodeURIComponent(org)}&periodId=${encodeURIComponent(activeDetail.period.id)}&membershipId=${encodeURIComponent(result.membership_id)}`}>Download payslip</a> : 'After finalization'}</td></tr>; })}</tbody></table></section>}
      {activeDetail && ['approved', 'finalized'].includes(activeDetail.period.status) && <section className="space-y-3 border border-blue-200 bg-white p-4 text-sm" aria-label="Payroll finalization">
        <h2 className="font-semibold">Payment safeguard and finalization</h2>
        <p className="text-slate-600">Only an approved statutory payroll can be finalized. A different administrator must first authorize its exact snapshot and net total. Finalization locks the record; it does not send a payment.</p>
        <p>Approved net pay: <strong className="font-mono">{(activeDetail.period.totals as Record<string, string> | null)?.net_pay ?? 'Missing'}</strong> NGN</p>
        {activeDetail.paymentAuthorization && <p role="status" className="text-blue-800">Payment safeguard authorized by {activeDetail.paymentAuthorization.approved_by} for snapshot {activeDetail.paymentAuthorization.snapshot_hash.slice(0, 12)}â€¦</p>}
        {activeDetail.period.status === 'approved' && <>
          <label className="block max-w-sm">Type the exact approved net pay to confirm<input className={control} inputMode="decimal" value={confirmedNet} onChange={event => setConfirmedNet(event.target.value)} /></label>
          <label className="flex items-start gap-2"><input type="checkbox" checked={finalizationConfirmed} onChange={event => setFinalizationConfirmed(event.target.checked)} />I reviewed the approved payroll snapshot and understand this action does not execute payment.</label>
          <div className="flex flex-wrap gap-2">
            {!activeDetail.paymentAuthorization && <button type="button" className={secondary} disabled={busy || !finalizationConfirmed || confirmedNet !== (activeDetail.period.totals as Record<string, string> | null)?.net_pay || user?.id === activeDetail.period.created_by} onClick={() => void mutate({ action: 'authorize_payment', periodId: activeDetail.period.id, revision: activeDetail.period.revision, confirmedNetPay: confirmedNet }, 'Payment safeguard recorded. A different administrator may finalize the approved snapshot.')}>Authorize payment safeguard</button>}
            {activeDetail.paymentAuthorization && <button type="button" className={primary} disabled={busy || !finalizationConfirmed || confirmedNet !== (activeDetail.period.totals as Record<string, string> | null)?.net_pay || user?.id === activeDetail.paymentAuthorization.approved_by} onClick={() => void mutate({ action: 'finalize', periodId: activeDetail.period.id, revision: activeDetail.period.revision, confirmedNetPay: confirmedNet }, 'Payroll finalized and locked. No payment was executed.')}>Finalize and lock payroll</button>}
          </div>
        </>}
        {activeDetail.period.status === 'finalized' && <p className="font-semibold text-blue-800">Finalized and locked. Payment execution remains a separate process.</p>}
      </section>}
      </div>
      <RecordActivityPanel entries={activity} loading={activityLoading} note={activityNote} onNoteChange={setActivityNote}
        onLogNote={() => void logActivityNote()} saving={savingActivity} error={activityError} />
      </div>}
    </>}
  </div>;
}
