'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { CodeEditorPanel, type CodeTest } from '@field/form-builder';
import { useAuth } from '@/lib/auth/auth-context';
import { hasPermission } from '@/lib/permissions/permissions';
import {
  evaluatePinnedFormula, validateDecimalPolicy, validateFormulaPinSet,
  type FormulaBinding, type FormulaParameter, type FormulaVersionSnapshot,
  type NestedFormulaReference, type FormulaValueType,
} from '@field/form-engine';

type Formula = { id: string; name: string; description: string };
type Version = { id: string; status: 'draft' | 'published' | 'archived'; version_number: number; revoked_at: string | null; snapshot_jsonb: FormulaVersionSnapshot };
type Catalog = { formula: Formula; versions: Version[] };
type PolicyDraft = { id: string; scale: string; significantDigits: string; rounding: string; roundingStage: string };
const emptyPolicy = (): PolicyDraft => ({ id: 'draft-half-up-v1', scale: '2', significantDigits: '18', rounding: 'half-up', roundingStage: 'result' });
const fieldClass = 'mt-1 block h-9 w-full rounded border border-slate-300 bg-white px-2 text-sm';
const buttonClass = 'rounded bg-blue-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50';
const quietButton = 'rounded border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 disabled:opacity-50';
const emptyEditor = () => ({ name: '', description: '', expression: '', parameters: [] as FormulaParameter[], outputType: 'decimal' as FormulaValueType,
  roundingScope: 'form-result' as '' | 'per-row' | 'form-result', policy: emptyPolicy(), dependencies: [] as NestedFormulaReference[],
  mode: 'expression' as 'expression' | 'code', codeLanguage: 'javascript' as 'javascript' | 'typescript',
  authoringMode: 'easy' as 'easy' | 'advanced', code: 'return amount;' });

export default function FormulaLibraryPage() {
  const { activeOrganization, currentRole, isLoading } = useAuth();
  const org = activeOrganization?.id ?? '';
  const canAuthor = hasPermission(currentRole, 'formulas.author');
  const canPublish = hasPermission(currentRole, 'formulas.publish');
  const canManage = hasPermission(currentRole, 'formulas.manage_access');
  const [formulas, setFormulas] = useState<Formula[]>([]);
  const [catalog, setCatalog] = useState<Catalog[]>([]);
  const [selected, setSelected] = useState<Formula | null>(null);
  const [version, setVersion] = useState<Version | null>(null);
  const [editor, setEditor] = useState(emptyEditor);
  const [access, setAccess] = useState<string[]>([]);
  const [samples, setSamples] = useState<Record<string, string>>({});
  const [result, setResult] = useState<string>('');
  const [codeTestPassed, setCodeTestPassed] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [codePanelOpen, setCodePanelOpen] = useState(false);
  const [roundingOpen, setRoundingOpen] = useState(false);

  const request = useCallback(async (path: string, init?: RequestInit) => {
    const response = await fetch(path, { ...init, headers: init?.body ? { 'Content-Type': 'application/json' } : undefined });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error ?? 'Formula request failed.');
    return body;
  }, []);

  const refresh = useCallback(async () => {
    if (!org) return;
    const [all, selectable] = await Promise.all([
      request(`/api/formulas?organizationId=${encodeURIComponent(org)}`),
      request(`/api/formulas?organizationId=${encodeURIComponent(org)}&selectable=1`),
    ]);
    setFormulas(all.formulas ?? []);
    setCatalog(selectable.formulas ?? []);
  }, [org, request]);

  useEffect(() => {
    setSelected(null); setVersion(null); setAccess([]); setEditor(emptyEditor()); setSamples({}); setResult('');
    if (isLoading || !org) return;
    let active = true;
    setLoading(true); setError('');
    refresh().catch(err => { if (active) setError(err.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [isLoading, org, refresh]);

  function loadSnapshot(snapshot: FormulaVersionSnapshot, formula: Formula) {
    setEditor({ name: formula.name, description: formula.description, expression: snapshot.expression,
      parameters: structuredClone(snapshot.parameters), outputType: snapshot.output.type, roundingScope: snapshot.output.roundingScope ?? '',
      policy: { ...snapshot.output.policy, scale: String(snapshot.output.policy.scale), significantDigits: String(snapshot.output.policy.significantDigits) },
      dependencies: structuredClone(snapshot.dependencies), mode: snapshot.engineVersion === 'quickjs-v1' ? 'code' : 'expression',
      codeLanguage: snapshot.codeLanguage ?? 'javascript', authoringMode: snapshot.authoringMode ?? 'advanced', code: snapshot.code ?? '' });
    setCodeTestPassed(Boolean((snapshot as FormulaVersionSnapshot & { testAttestation?: { passed?: boolean; sourceHash?: string } }).testAttestation?.passed &&
      (snapshot as FormulaVersionSnapshot & { testAttestation?: { passed?: boolean; sourceHash?: string } }).testAttestation?.sourceHash === snapshot.contentHash));
    setSamples({}); setResult('');
  }

  async function choose(formulaId: string) {
    setError(''); setNotice('');
    if (!formulaId) { setSelected(null); setVersion(null); setEditor(emptyEditor()); return; }
    try {
      const detail = await request(`/api/formulas/${encodeURIComponent(formulaId)}?organizationId=${encodeURIComponent(org)}`);
      const formula = detail.formula as Formula;
      const versions = detail.versions as Version[];
      const chosen = versions.find(v => v.status === 'draft') ?? versions.find(v => v.status === 'published') ?? versions[0] ?? null;
      setSelected(formula); setVersion(chosen);
      if (chosen) loadSnapshot(chosen.snapshot_jsonb, formula);
      if (canManage) {
        const grants = await request(`/api/formulas/${encodeURIComponent(formulaId)}/access?organizationId=${encodeURIComponent(org)}`);
        setAccess((grants.access ?? []).map((row: { role_key: string }) => row.role_key));
      }
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not load formula.'); }
  }

  function content() {
    const policy = { id: editor.policy.id.trim(), scale: Number(editor.policy.scale), significantDigits: Number(editor.policy.significantDigits),
      rounding: editor.policy.rounding as 'half-up' | 'half-even' | 'down' | 'floor' | 'ceil',
      roundingStage: editor.policy.roundingStage as 'each-operation' | 'result' };
    if (!policy.id) throw new Error('Policy ID is missing. Open Advanced rounding to enter it.');
    if (!editor.policy.scale.trim() || !Number.isInteger(policy.scale) || policy.scale < 0 || policy.scale > 20)
      throw new Error('Scale must be a whole number from 0 to 20. Open Advanced rounding.');
    if (!editor.policy.significantDigits.trim() || !Number.isInteger(policy.significantDigits) || policy.significantDigits < 18 ||
        policy.significantDigits > 100 || policy.significantDigits <= policy.scale)
      throw new Error('Significant digits must be a whole number from 18 to 100 and greater than Scale. Open Advanced rounding.');
    if (!['half-up', 'half-even', 'down', 'floor', 'ceil'].includes(policy.rounding))
      throw new Error('Rounding method is invalid. Open Advanced rounding.');
    if (!['result', 'each-operation'].includes(policy.roundingStage))
      throw new Error('Round at is invalid. Open Advanced rounding.');
    validateDecimalPolicy(policy);
    if (editor.outputType === 'decimal' && !editor.roundingScope) throw new Error('Choose whether output rounding applies per grid row or to a form result.');
    const parameters = editor.parameters.map(parameter => ({ ...parameter,
      defaultValue: parameter.defaultValue === undefined || parameter.defaultValue === '' ? undefined
        : parameter.type === 'boolean' ? String(parameter.defaultValue) === 'true' : parameter.defaultValue }));
    const roundingScope = editor.roundingScope || undefined;
    return { expression: editor.mode === 'code' ? '' : editor.expression, parameters, output: { type: editor.outputType, policy,
      roundingScope: editor.outputType === 'decimal' ? roundingScope : undefined }, dependencies: editor.mode === 'code' ? [] : editor.dependencies,
      ...(editor.mode === 'code' ? { code: editor.code, codeLanguage: editor.codeLanguage, authoringMode: editor.authoringMode } : {}) };
  }

  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true); setError(''); setNotice('');
    try { await action(); await refresh(); setNotice(success); }
    catch (err) { setError(err instanceof Error ? err.message : 'Formula operation failed.'); }
    finally { setBusy(false); }
  }

  async function save() {
    const sampleValues = samples;
    await run(async () => {
      const contract = content();
      if (selected && version?.status === 'draft') {
        await request(`/api/formula-versions/${encodeURIComponent(version.id)}`, { method: 'PATCH', body: JSON.stringify({ organizationId: org, action: 'edit', content: contract }) });
        if (editor.name !== selected.name || editor.description !== selected.description) {
          await request(`/api/formulas/${encodeURIComponent(selected.id)}`, { method: 'PATCH', body: JSON.stringify({ organizationId: org, name: editor.name, description: editor.description }) });
        }
        await choose(selected.id);
        setSamples(sampleValues);
      } else if (!selected) {
        const created = await request('/api/formulas', { method: 'POST', body: JSON.stringify({ organizationId: org, name: editor.name, description: editor.description, content: contract }) });
        await choose(created.formula.id);
        setSamples(sampleValues);
      }
    }, 'Formula draft saved.');
  }

  async function testFormula(): Promise<CodeTest> {
    setResult(''); setError('');
    try {
      const contract = content();
      if (editor.mode === 'code') {
        if (!selected || version?.status !== 'draft') throw new Error('Save the code formula draft before testing it for publication.');
        await request(`/api/formula-versions/${encodeURIComponent(version.id)}`, { method: 'PATCH', body: JSON.stringify({ organizationId: org, action: 'edit', content: contract }) });
        const inputs = Object.fromEntries(contract.parameters.filter(parameter => samples[parameter.key] !== undefined && samples[parameter.key] !== '').map(parameter =>
          [parameter.key, parameter.type === 'boolean' ? samples[parameter.key] === 'true' : samples[parameter.key]]));
        const tested = await request('/api/formulas/test-code', { method: 'POST', body: JSON.stringify({ organizationId: org, draftVersionId: version.id, inputs }) });
        setResult(JSON.stringify(tested.value));
        setCodeTestPassed(tested.passed === true);
        return { result: String(tested.value), durationMs: tested.durationMs };
      }
      const root: FormulaVersionSnapshot = { id: 'local-draft-test', formulaId: selected?.id ?? 'local-formula-test', version: version?.version_number ?? 1,
        engineVersion: 'expression-v2', ...contract, contentHash: 'sample-only' };
      const closure = [root];
      for (const dependency of contract.dependencies) {
        const data = await request(`/api/formula-versions/${encodeURIComponent(dependency.formulaVersionId)}/pin?organizationId=${encodeURIComponent(org)}`);
        closure.push(...data.pin.versions);
      }
      const pin = { rootVersionId: root.id, versions: [...new Map(closure.map(item => [item.id, item])).values()] };
      validateFormulaPinSet(pin);
      const inputs = Object.fromEntries(contract.parameters.filter(parameter => samples[parameter.key] !== undefined && samples[parameter.key] !== '').map(parameter =>
        [parameter.key, { kind: 'constant', value: parameter.type === 'boolean' ? samples[parameter.key] === 'true' : samples[parameter.key] } as FormulaBinding]));
      setResult(String(evaluatePinnedFormula(pin, inputs, () => undefined)));
      return { result: 'Expression test completed.' };
    } catch (err) { const message = err instanceof Error ? err.message : 'Formula test failed.'; setError(message); return { error: message }; }
  }

  function editParameter(index: number, changes: Partial<FormulaParameter>) {
    setEditor(current => ({ ...current, parameters: current.parameters.map((item, i) => i === index ? { ...item, ...changes } : item) }));
  }

  const editable = canAuthor && (!selected || version?.status === 'draft');
  const versionChoices = catalog.flatMap(item => item.versions.map(v => ({ id: v.id, label: `${item.formula.name} · v${v.version_number}`, parameters: v.snapshot_jsonb.parameters })));
  return <div className="mx-auto max-w-6xl space-y-4 text-slate-900">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
      <div><h1 className="text-xl font-bold">Formula Library</h1><p className="text-sm text-slate-500">Reusable expression calculations for {activeOrganization?.name ?? 'your organization'}.</p></div>
      <Link className={quietButton} href="/forms">Form Builder</Link>
    </header>
    {!org && !isLoading && <p role="alert" className="border border-amber-200 bg-amber-50 p-4">Select an organization to use formulas.</p>}
    {loading && <p role="status" className="border bg-white p-5">Loading formulas…</p>}
    {error && <p role="alert" className="border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {notice && <p role="status" className="border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">{notice}</p>}
    <div className="grid gap-4 lg:grid-cols-[15rem_1fr]">
      <aside data-tour="formula-list" className="rounded border border-slate-200 bg-white p-3">
        <div className="flex items-center justify-between gap-2"><h2 className="font-semibold">Formulas</h2>{canAuthor && <button data-tour="formula-new" className={quietButton} type="button" onClick={() => void choose('')}>New</button>}</div>
        <div data-tour="formula-items" className="mt-3 space-y-1">{formulas.map(formula => <button key={formula.id} type="button" onClick={() => void choose(formula.id)} className={`block w-full rounded px-2 py-2 text-left text-sm ${selected?.id === formula.id ? 'bg-blue-50 font-semibold text-blue-800' : 'hover:bg-slate-50'}`}>{formula.name}</button>)}</div>
        {!formulas.length && !loading && <p className="mt-3 text-sm text-slate-500">No formulas yet.</p>}
      </aside>
      <main data-tour="formula-editor" data-formula-selected={selected ? 'true' : 'false'} className="space-y-4 rounded border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">{selected ? selected.name : 'New formula'}</h2><span className="rounded bg-slate-100 px-2 py-1 text-xs">{version ? `Version ${version.version_number} · ${version.status}${version.revoked_at ? ' · revoked' : ''}` : 'Draft'}</span></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm">Name<input className={fieldClass} value={editor.name} disabled={!editable} onChange={event => setEditor({ ...editor, name: event.target.value })} /></label>
          <label className="text-sm">Description<input className={fieldClass} value={editor.description} disabled={!editable} onChange={event => setEditor({ ...editor, description: event.target.value })} /></label>
        </div>
        <div className="flex gap-2 border-t border-slate-200 pt-3"><button className={editor.mode === 'expression' ? buttonClass : quietButton} type="button" aria-pressed={editor.mode === 'expression'} disabled={!editable} onClick={() => setEditor({ ...editor, mode: 'expression' })}>Expression</button><button className={editor.mode === 'code' ? buttonClass : quietButton} type="button" aria-pressed={editor.mode === 'code'} disabled={!editable} onClick={() => setEditor({ ...editor, mode: 'code', dependencies: [] })}>JavaScript / TypeScript</button></div>
        {editor.mode === 'expression' ? <><label className="block text-sm">Expression<textarea className="mt-1 min-h-24 w-full rounded border border-slate-300 p-2 font-mono text-sm" value={editor.expression} disabled={!editable} onChange={event => setEditor({ ...editor, expression: event.target.value })} placeholder="amount * rate / 100" /></label><p className="text-xs text-slate-500">Use parameter keys and nested formula aliases. IF, AND, OR, NOT, SUM, MIN, MAX and COUNT are available. Rates should be explicit parameters.</p></> : <><label className="block text-sm">Language<select className={fieldClass} value={editor.codeLanguage} disabled={!editable} onChange={event => { setEditor({ ...editor, codeLanguage: event.target.value as 'javascript' | 'typescript' }); setCodeTestPassed(false); }}><option value="javascript">JavaScript</option><option value="typescript">TypeScript</option></select></label><button type="button" data-tour="formula-code-button" className={buttonClass} onClick={() => setCodePanelOpen(true)}>Write code</button><p className="text-xs text-slate-500">Edit, test, save and publish in the wide code editor. Calculations run in the isolated QuickJS worker.</p></>}
        <section className="space-y-2 border-t border-slate-200 pt-3"><div className="flex items-center justify-between"><h3 className="font-semibold">Input parameters</h3>{editable && <button type="button" className={quietButton} onClick={() => setEditor({ ...editor, parameters: [...editor.parameters, { key: '', type: 'decimal', required: true }] })}>Add input</button>}</div>
          {editor.parameters.map((parameter, index) => <div key={index} className="grid gap-2 rounded bg-slate-50 p-2 sm:grid-cols-[1fr_9rem_7rem_1fr_auto]">
            <input aria-label={`Parameter ${index + 1} key`} className={fieldClass} placeholder="key" value={parameter.key} disabled={!editable} onChange={event => editParameter(index, { key: event.target.value })} />
            <select aria-label={`Parameter ${index + 1} type`} className={fieldClass} value={parameter.type} disabled={!editable} onChange={event => editParameter(index, { type: event.target.value as FormulaValueType })}><option value="decimal">Decimal</option><option value="boolean">Boolean</option><option value="string">Text</option></select>
            <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={parameter.required} disabled={!editable} onChange={event => editParameter(index, { required: event.target.checked })} />Required</label>
            <input aria-label={`Parameter ${index + 1} default`} className={fieldClass} placeholder="Optional default" value={String(parameter.defaultValue ?? '')} disabled={!editable} onChange={event => editParameter(index, { defaultValue: event.target.value || undefined })} />
            {editable && <button type="button" className={quietButton} onClick={() => setEditor({ ...editor, parameters: editor.parameters.filter((_, i) => i !== index) })}>Remove</button>}
          </div>)}
        </section>
        <section className="space-y-2 border-t border-slate-200 pt-3"><div className="flex items-center justify-between"><h3 className="font-semibold">Nested formulas</h3>{editable && <button type="button" className={quietButton} onClick={() => setEditor({ ...editor, dependencies: [...editor.dependencies, { alias: '', formulaVersionId: '', inputs: {} }] })}>Add nested formula</button>}</div>
          {editor.dependencies.map((dependency, index) => {
            const selectedVersion = versionChoices.find(item => item.id === dependency.formulaVersionId);
            return <div key={index} className="space-y-2 rounded border border-slate-200 p-3">
              <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]"><input aria-label={`Nested alias ${index + 1}`} className={fieldClass} placeholder="Alias used in expression" value={dependency.alias} disabled={!editable} onChange={event => setEditor({ ...editor, dependencies: editor.dependencies.map((item, i) => i === index ? { ...item, alias: event.target.value } : item) })} />
                <select aria-label={`Nested version ${index + 1}`} className={fieldClass} value={dependency.formulaVersionId} disabled={!editable} onChange={event => setEditor({ ...editor, dependencies: editor.dependencies.map((item, i) => i === index ? { ...item, formulaVersionId: event.target.value, inputs: {} } : item) })}><option value="">Select published version</option>{versionChoices.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select>
                {editable && <button type="button" className={quietButton} onClick={() => setEditor({ ...editor, dependencies: editor.dependencies.filter((_, i) => i !== index) })}>Remove</button>}</div>
              {selectedVersion?.parameters.map(parameter => {
                const binding = dependency.inputs[parameter.key];
                const set = (next: FormulaBinding) => setEditor({ ...editor, dependencies: editor.dependencies.map((item, i) => i === index ? { ...item, inputs: { ...item.inputs, [parameter.key]: next } } : item) });
                return <div key={parameter.key} className="grid gap-2 sm:grid-cols-[10rem_1fr_1fr]"><span className="text-sm">{parameter.key} ({parameter.type})</span>
                  <select aria-label={`${dependency.alias} ${parameter.key} source`} className={fieldClass} value={binding?.kind ?? ''} disabled={!editable} onChange={event => set(event.target.value === 'reference' ? { kind: 'reference', ref: editor.parameters[0]?.key ?? '' } : { kind: 'constant', value: parameter.type === 'boolean' ? false : '' })}><option value="">Choose source</option><option value="reference">Parent input</option><option value="constant">Constant</option></select>
                  {binding?.kind === 'reference' ? <select aria-label={`${dependency.alias} ${parameter.key} parent input`} className={fieldClass} value={binding.ref} disabled={!editable} onChange={event => set({ kind: 'reference', ref: event.target.value })}>{editor.parameters.map(parent => <option key={parent.key} value={parent.key}>{parent.key}</option>)}</select>
                    : binding?.kind === 'constant' ? <input aria-label={`${dependency.alias} ${parameter.key} constant`} className={fieldClass} value={String(binding.value)} disabled={!editable} onChange={event => set({ kind: 'constant', value: parameter.type === 'boolean' ? event.target.value === 'true' : event.target.value })} /> : null}
                </div>;
              })}</div>;
          })}
        </section>
        <section className="space-y-3 border-t border-slate-200 pt-3"><h3 className="font-semibold">Output and decimal policy</h3><p className="text-xs text-slate-500">Default display: 2 decimals, 18 significant digits, half up at the final result. Confirm the policy with your business approver before real payroll.</p>
          <div className="grid gap-2 sm:grid-cols-3">
            <label className="text-sm">Output type<select className={fieldClass} value={editor.outputType} disabled={!editable} onChange={event => setEditor({ ...editor, outputType: event.target.value as FormulaValueType })}><option value="decimal">Decimal</option><option value="boolean">Boolean</option><option value="string">Text</option></select></label>
            <label className="text-sm">Output rounding scope<select className={fieldClass} value={editor.roundingScope} disabled={!editable || editor.outputType !== 'decimal'} onChange={event => setEditor({ ...editor, roundingScope: event.target.value as typeof editor.roundingScope })}><option value="">Choose</option><option value="per-row">Each grid row</option><option value="form-result">Form result or total</option></select></label>
          </div>
          <button type="button" className={quietButton} aria-expanded={roundingOpen} onClick={() => setRoundingOpen(!roundingOpen)}>Advanced rounding {roundingOpen ? '▴' : '▾'}</button>
          {roundingOpen && <div className="grid gap-2 sm:grid-cols-3">
            <label className="text-sm">Policy ID<input className={fieldClass} value={editor.policy.id} disabled={!editable} onChange={event => setEditor({ ...editor, policy: { ...editor.policy, id: event.target.value } })} /></label>
            <label className="text-sm">Scale<input className={fieldClass} type="number" min="0" max="20" value={editor.policy.scale} disabled={!editable} onChange={event => setEditor({ ...editor, policy: { ...editor.policy, scale: event.target.value } })} /></label>
            <label className="text-sm">Significant digits<input className={fieldClass} type="number" min="18" max="100" value={editor.policy.significantDigits} disabled={!editable} onChange={event => setEditor({ ...editor, policy: { ...editor.policy, significantDigits: event.target.value } })} /></label>
            <label className="text-sm">Rounding<select className={fieldClass} value={editor.policy.rounding} disabled={!editable} onChange={event => setEditor({ ...editor, policy: { ...editor.policy, rounding: event.target.value } })}><option value="">Choose</option><option value="half-up">Half up</option><option value="half-even">Half even</option><option value="down">Down</option><option value="floor">Floor</option><option value="ceil">Ceil</option></select></label>
            <label className="text-sm">Round at<select className={fieldClass} value={editor.policy.roundingStage} disabled={!editable} onChange={event => setEditor({ ...editor, policy: { ...editor.policy, roundingStage: event.target.value } })}><option value="">Choose</option><option value="result">Final result</option><option value="each-operation">Each operation</option></select></label>
          </div>}
        </section>
        <section className="space-y-2 border-t border-slate-200 pt-3"><h3 className="font-semibold">Test with sample inputs</h3><p className="text-xs text-slate-500">Tests use the selected engine only; no submission or business record is created.</p>
        <div className="grid gap-2 sm:grid-cols-3">{editor.parameters.map(parameter => <label key={parameter.key} className="text-sm">{parameter.key || 'New input'}<input className={fieldClass} value={samples[parameter.key] ?? ''} onChange={event => { setSamples({ ...samples, [parameter.key]: event.target.value }); if (editor.mode === 'code') setCodeTestPassed(false); }} /></label>)}</div>
          <button type="button" className={quietButton} onClick={() => void testFormula()}>Run test</button>{result && <output className="ml-3 text-sm font-semibold text-blue-800">Result: {result}</output>}
        </section>
        <div className="flex flex-wrap gap-2 border-t border-slate-200 pt-3">
          {editable && <button type="button" className={buttonClass} disabled={busy || !org} onClick={() => void save()}>{selected ? 'Save draft' : 'Create formula'}</button>}
          {selected && version?.status === 'draft' && canPublish && <button type="button" className={quietButton} disabled={busy || (version.snapshot_jsonb.engineVersion === 'quickjs-v1' && !codeTestPassed)} onClick={() => void run(async () => { await request(`/api/formula-versions/${encodeURIComponent(version.id)}`, { method: 'PATCH', body: JSON.stringify({ organizationId: org, action: 'publish' }) }); await choose(selected.id); }, 'Formula version published.')}>Publish saved draft</button>}
          {selected && version?.status !== 'draft' && canAuthor && <button type="button" className={quietButton} disabled={busy} onClick={() => void run(async () => { await request(`/api/formulas/${encodeURIComponent(selected.id)}/draft`, { method: 'POST', body: JSON.stringify({ organizationId: org }) }); await choose(selected.id); }, 'New draft created. Existing published versions stay unchanged.')}>Create new draft</button>}
          {selected && version?.status === 'published' && canPublish && <button type="button" className={quietButton} disabled={busy} onClick={() => void run(async () => { await request(`/api/formula-versions/${encodeURIComponent(version.id)}`, { method: 'PATCH', body: JSON.stringify({ organizationId: org, action: 'archive' }) }); await choose(selected.id); }, 'Version archived. Existing pinned forms can still use it.')}>Archive version</button>}
        </div>
        {selected && version && !version.revoked_at && canManage && <div className="flex flex-wrap items-end gap-2 border-t border-red-200 pt-3"><label className="text-sm">Emergency revocation reason<input className={fieldClass} value={reason} onChange={event => setReason(event.target.value)} /></label><button type="button" className="rounded border border-red-300 px-3 py-2 text-sm text-red-800 disabled:opacity-50" disabled={busy || !reason.trim()} onClick={() => void run(async () => { await request(`/api/formula-versions/${encodeURIComponent(version.id)}`, { method: 'PATCH', body: JSON.stringify({ organizationId: org, action: 'revoke', reason }) }); await choose(selected.id); }, 'Version revoked. Affected submissions now fail clearly.')}>Revoke version</button></div>}
        {selected && canManage && <section className="space-y-2 border-t border-slate-200 pt-3"><h3 className="font-semibold">Use access</h3><p className="text-xs text-slate-500">Administrators can always author, publish, manage access and use formulas. Grant form users access by role.</p>{(['manager', 'employee'] as const).map(role => <label key={role} className="mr-5 inline-flex items-center gap-2 text-sm"><input type="checkbox" checked={access.includes(role)} disabled={busy} onChange={event => void run(async () => { await request(`/api/formulas/${encodeURIComponent(selected.id)}/access`, { method: 'PUT', body: JSON.stringify({ organizationId: org, role, enabled: event.target.checked }) }); await choose(selected.id); }, 'Formula access updated.')} />{role}</label>)}</section>}
        <CodeEditorPanel open={codePanelOpen && editor.mode === 'code'} onClose={() => setCodePanelOpen(false)} organizationId={org} language={editor.codeLanguage} source={editor.code}
          authoringMode={editor.authoringMode} onModeChange={authoringMode => { setEditor(current => ({ ...current, authoringMode,
            code: authoringMode === 'advanced' ? 'function calculate(input) {\n  return input.fields.amount;\n}' : 'return amount;' })); setCodeTestPassed(false); }}
          onSuggestInputs={inputs => setEditor(current => ({ ...current, parameters: [...current.parameters,
            ...inputs.filter(item => !current.parameters.some(parameter => parameter.key === item.key))
              .map(item => ({ key: item.key, type: item.type, required: true }))] }))}
          onTemplate={template => { setEditor(current => ({ ...current, code: template.source, parameters: Object.keys(template.samples).map(key => ({ key, type: 'decimal' as const, required: true })) })); setSamples(template.samples); setCodeTestPassed(false); }}
          onSourceChange={code => { setEditor(current => ({ ...current, code })); setCodeTestPassed(false); }}
          fields={editor.parameters.filter(parameter => !editor.code.includes(`input.variables.${parameter.key}`) || editor.code.includes(`input.fields.${parameter.key}`)).map(parameter => ({ key: parameter.key, label: parameter.key, scope: 'field' }))}
          variables={editor.parameters.filter(parameter => editor.code.includes(`input.variables.${parameter.key}`)).map(parameter => ({ key: parameter.key, label: parameter.key, scope: 'variable' }))}
          samples={samples} onSampleChange={(key, value) => { setSamples(current => ({ ...current, [key]: value })); setCodeTestPassed(false); }}
          onTest={testFormula} onSave={save} canPublish={Boolean(selected && version?.status === 'draft' && canPublish && codeTestPassed)}
          onPublish={async () => { if (!selected || !version) return; await request(`/api/formula-versions/${encodeURIComponent(version.id)}`, { method: 'PATCH', body: JSON.stringify({ organizationId: org, action: 'publish' }) }); await choose(selected.id); }} disabled={!editable}>
          <label className="block text-sm">Formula name<input className={fieldClass} value={editor.name} onChange={event => setEditor(current => ({ ...current, name: event.target.value }))} /></label>
          <p className="text-xs text-slate-500">Add inputs and select the approved rounding policy in the Formula Library form before saving.</p>
        </CodeEditorPanel>
      </main>
    </div>
  </div>;
}
