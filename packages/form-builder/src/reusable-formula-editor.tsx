"use client";

import React, { useEffect, useMemo, useState } from 'react';
import {
  evaluatePinnedFormula,
  validateFormulaPinSet,
  type FormulaPinSet,
  type FormulaBinding,
  type FormulaVersionSnapshot,
  type ReusableFormulaCalculation,
  type CalculationConfig,
  type DetailsColumnDefinition,
  type FieldDefinition,
} from '@field/form-engine';
import { calculationContext } from './calculation-authoring';
import { CodeEditorPanel, type CodeTest } from './code-editor-panel';
import type { VisualCalculationBuilderProps } from './calculation-builder';

interface CatalogItem {
  formula: { id: string; name: string; description: string };
  versions: Array<{ id: string; version_number: number; snapshot_jsonb: FormulaVersionSnapshot }>;
}

export function ReusableFormulaEditor({ schema, field, organizationId, onReusableChange, codeLanguage }: VisualCalculationBuilderProps & { schema: NonNullable<VisualCalculationBuilderProps['schema']>; codeLanguage?: 'javascript' | 'typescript' }) {
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [pin, setPin] = useState<FormulaPinSet | null>(null);
  const [samples, setSamples] = useState<Record<string, string>>({});
  const [test, setTest] = useState<{ output?: string | boolean; error?: string; durationMs?: number } | null>(null);
  const [codeOpen, setCodeOpen] = useState(false);
  const [codeName, setCodeName] = useState('');
  const [codeSource, setCodeSource] = useState('return amount;');
  const [authoringMode, setAuthoringMode] = useState<'easy' | 'advanced'>('easy');
  const [draftVersionId, setDraftVersionId] = useState('');
  const [draftFormulaId, setDraftFormulaId] = useState('');
  const [passed, setPassed] = useState(false);
  const [codeSamples, setCodeSamples] = useState<Record<string, string>>({});
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [variableKeys, setVariableKeys] = useState('');
  const [policy, setPolicy] = useState({ id: 'draft-half-up-v1', scale: '2', significantDigits: '18', rounding: 'half-up', roundingStage: 'result' });
  const config = 'calculationConfig' in field ? field.calculationConfig : undefined;
  const execution = config?.execution?.language === 'reusable' ? config.execution : undefined;
  const { formFields, rowFields, rowTab } = calculationContext(schema, field.id);
  const available = useMemo(() => [
    ...formFields.filter(f => f.id !== field.id).map(f => ({ ref: `fields.${f.key}`, label: f.label, type: f.type, scope: 'Form' })),
    ...rowFields.filter(f => f.id !== field.id).map(f => ({ ref: `row.${f.key}`, label: f.label, type: f.type, scope: 'Grid row' })),
  ], [formFields, rowFields, field.id]);
  const codeFields = available.filter(item => ['number', 'currency', 'calculated'].includes(item.type));

  async function api(path: string, init?: RequestInit) {
    const response = await fetch(path, { ...init, headers: init?.body ? { 'Content-Type': 'application/json' } : undefined });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error ?? 'Formula request failed.');
    return body;
  }

  function codeContent() {
    if (!codeName.trim()) throw new Error('Enter a formula name.');
    const variableNames = variableKeys.split(',').map(value => value.trim()).filter(Boolean);
    if (!selectedKeys.length && !variableNames.length) throw new Error('Select an input field or add a variable.');
    if (variableNames.some(key => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) || new Set([...selectedKeys, ...variableNames]).size !== selectedKeys.length + variableNames.length) throw new Error('Variable names must be unique identifiers.');
    if (!policy.id.trim() || !policy.scale.trim() || !policy.rounding) throw new Error('Set a decimal scale and rounding policy. Confirm it before real use.');
    return { expression: '', code: codeSource, codeLanguage, authoringMode, dependencies: [],
      parameters: [...selectedKeys, ...variableNames].map(key => ({ key, type: 'decimal', required: true })),
      output: { type: 'decimal', roundingScope: rowTab ? 'per-row' : 'form-result', policy: {
        id: policy.id, scale: Number(policy.scale), significantDigits: Number(policy.significantDigits),
        rounding: policy.rounding, roundingStage: policy.roundingStage,
      } },
    };
  }

  async function saveCodeDraft() {
    if (!organizationId || !codeLanguage) throw new Error('Select an organization and code mode.');
    const content = codeContent();
    if (draftVersionId) {
      await api(`/api/formula-versions/${encodeURIComponent(draftVersionId)}`, { method: 'PATCH', body: JSON.stringify({ organizationId, action: 'edit', content }) });
    } else {
      const created = await api('/api/formulas', { method: 'POST', body: JSON.stringify({ organizationId, name: codeName, description: '', content }) });
      setDraftFormulaId(created.formula.id);
      setDraftVersionId(created.version.id);
      return created.version.id as string;
    }
    setPassed(false);
    return draftVersionId;
  }

  async function testCodeDraft(): Promise<CodeTest> {
    const id = await saveCodeDraft();
    const inputs = Object.fromEntries([...selectedKeys, ...variableKeys.split(',').map(value => value.trim()).filter(Boolean)].filter(key => codeSamples[key] !== undefined && codeSamples[key] !== '').map(key => [key, codeSamples[key]]));
    const tested = await api('/api/formulas/test-code', { method: 'POST', body: JSON.stringify({ organizationId, draftVersionId: id, inputs }) });
    setPassed(tested.passed === true);
    return { result: String(tested.value), durationMs: tested.durationMs };
  }

  async function publishCodeDraft() {
    if (!organizationId || !draftVersionId || !passed) throw new Error('Run a passing test for the current source before publishing.');
    await api(`/api/formula-versions/${encodeURIComponent(draftVersionId)}`, { method: 'PATCH', body: JSON.stringify({ organizationId, action: 'publish' }) });
    const data = await api(`/api/formulas?organizationId=${encodeURIComponent(organizationId)}&selectable=1`);
    setCatalog(data.formulas ?? []);
    await selectVersion(draftVersionId);
    setCodeOpen(false);
  }

  useEffect(() => {
    if (!organizationId) return;
    const controller = new AbortController();
    setLoading(true); setError('');
    fetch(`/api/formulas?organizationId=${encodeURIComponent(organizationId)}&selectable=1`, { signal: controller.signal })
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? 'Could not load formula library.');
        setCatalog(data.formulas ?? []);
      })
      .catch(err => { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not load formulas.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [organizationId]);

  useEffect(() => {
    const pinned = schema.formulaPins?.find(item => item.rootVersionId === execution?.formulaVersionId) ?? null;
    setPin(pinned);
  }, [schema.formulaPins, execution?.formulaVersionId]);

  const root = pin?.versions.find(version => version.id === pin.rootVersionId) ?? null;
  const choices = catalog.flatMap(item => item.versions.filter(version => {
    if (codeLanguage && (version.snapshot_jsonb.engineVersion !== 'quickjs-v1' || version.snapshot_jsonb.codeLanguage !== codeLanguage)) return false;
    if (!codeLanguage && version.snapshot_jsonb.engineVersion === 'quickjs-v1') return false;
    const scope = version.snapshot_jsonb.output.roundingScope;
    return !scope || (scope === 'per-row' ? Boolean(rowTab) : !rowTab);
  }).map(version => ({
    id: version.id, label: `${item.formula.name} · v${version.version_number}`, description: item.formula.description,
  }))); 

  async function selectVersion(id: string) {
    if (!id || !organizationId || !onReusableChange) return;
    setError(''); setTest(null);
    try {
      const response = await fetch(`/api/formula-versions/${encodeURIComponent(id)}/pin?organizationId=${encodeURIComponent(organizationId)}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'Formula version is unavailable.');
      const selected = data.pin as FormulaPinSet;
      validateFormulaPinSet(selected);
      const version = selected.versions.find(item => item.id === id);
      if (!version) throw new Error('Formula version snapshot is incomplete.');
      setPin(selected);
      onReusableChange({ calculationConfig: { operation: 'custom', execution: {
        version: 2, language: 'reusable', formulaVersionId: id, inputs: {}, policy: version.output.policy,
      } } } as Partial<FieldDefinition & DetailsColumnDefinition>, selected);
    } catch (err) { setError(err instanceof Error ? err.message : 'Formula version is unavailable.'); }
  }

  function setBinding(key: string, binding?: FormulaBinding) {
    if (!execution || !pin || !onReusableChange) return;
    const inputs = { ...execution.inputs };
    if (binding) inputs[key] = binding;
    else delete inputs[key];
    const next: ReusableFormulaCalculation = { ...execution, inputs };
    onReusableChange({ calculationConfig: { ...(config as CalculationConfig), execution: next } } as Partial<FieldDefinition & DetailsColumnDefinition>, pin);
    setTest(null);
  }

  async function testFormula() {
    if (!pin || !execution) return;
    try {
      if (root?.engineVersion === 'quickjs-v1') {
        const inputs = Object.fromEntries(root.parameters.map(parameter => {
          const binding = execution.inputs[parameter.key];
          return [parameter.key, binding?.kind === 'constant' ? binding.value : binding?.kind === 'reference' ? samples[binding.ref] : parameter.defaultValue];
        }).filter(([, value]) => value !== undefined));
        const response = await fetch('/api/formulas/test-code', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ organizationId, versionId: root.id, inputs }) });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? 'Code formula test failed.');
        setTest({ output: data.value, durationMs: data.durationMs });
        return;
      }
      const output = evaluatePinnedFormula(pin, execution.inputs, ref => samples[ref]);
      setTest({ output });
    } catch (err) { setTest({ error: err instanceof Error ? err.message : 'Formula test failed.' }); }
  }

  return <section className="fb-reusable-formula" aria-label="Reusable formula">
    {codeLanguage && <button type="button" onClick={() => setCodeOpen(true)}>Write code</button>}
    <p className="fb-help"><a href="/formulas">Open Formula Library to create, edit, publish or manage access</a></p>
    <label>Published formula version
      <select aria-label="Published formula version" value={execution?.formulaVersionId ?? ''} onChange={event => void selectVersion(event.target.value)} disabled={!organizationId || loading || !onReusableChange}>
        <option value="">Select a formula</option>
        {choices.map(choice => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
      </select>
    </label>
    {loading && <p role="status">Loading formula library…</p>}
    {!loading && !choices.length && <p className="fb-help">No published {codeLanguage ? `${codeLanguage === 'javascript' ? 'JavaScript' : 'TypeScript'} ` : ''}formulas are available. Create, test and publish one in the <a href="/formulas">Formula Library</a>, then return here.</p>}
    {error && <p role="alert">{error}</p>}
    {root && execution && <>
      <p className="fb-help">Version {root.version} · {root.engineVersion}. The published form will pin this version and every nested dependency.</p>
      <div className="fb-reusable-params">
        <strong>Map inputs</strong>
        {root.parameters.map(parameter => {
          const binding = execution.inputs[parameter.key];
          const candidates = available.filter(item => parameter.type === 'decimal'
            ? ['number', 'currency', 'calculated'].includes(item.type)
            : parameter.type === 'boolean' ? item.type === 'checkbox' : !['number', 'currency', 'calculated', 'checkbox'].includes(item.type));
          return <div key={parameter.key} className="fb-reusable-param">
            <label>{parameter.key} <small>{parameter.type}{parameter.required ? ' · required' : ' · optional'}</small>
              <select aria-label={`${parameter.key} source`} value={binding?.kind === 'reference' ? 'reference' : binding?.kind === 'constant' ? 'constant' : ''} onChange={event => setBinding(parameter.key, event.target.value === 'reference' ? { kind: 'reference', ref: candidates[0]?.ref ?? '' } : event.target.value === 'constant' ? { kind: 'constant', value: parameter.type === 'boolean' ? false : '' } : undefined)}>
                <option value="">{parameter.defaultValue === undefined ? 'Choose input' : 'Use default'}</option>
                <option value="reference" disabled={!candidates.length}>Form or grid field</option>
                <option value="constant">Constant</option>
              </select>
            </label>
            {binding?.kind === 'reference' && <label>Field
              <select aria-label={`${parameter.key} field`} value={binding.ref} onChange={event => setBinding(parameter.key, { kind: 'reference', ref: event.target.value })}>
                {candidates.map(item => <option key={item.ref} value={item.ref}>{item.scope}: {item.label} ({item.ref})</option>)}
              </select>
            </label>}
            {binding?.kind === 'constant' && (parameter.type === 'boolean'
              ? <label>Value<select aria-label={`${parameter.key} constant`} value={String(binding.value)} onChange={event => setBinding(parameter.key, { kind: 'constant', value: event.target.value === 'true' })}><option value="false">False</option><option value="true">True</option></select></label>
              : <label>Value<input aria-label={`${parameter.key} constant`} value={String(binding.value)} onChange={event => setBinding(parameter.key, { kind: 'constant', value: event.target.value })} placeholder={parameter.type === 'decimal' ? 'Decimal string, e.g. 7.5' : 'Text'} /></label>)}
          </div>;
        })}
      </div>
      <div className="fb-reusable-test">
        <strong>Test with sample values</strong>
        <p className="fb-help">Tests do not create submissions or business records. Code formulas run on the server in the isolated QuickJS worker.</p>
        {[...new Set(Object.values(execution.inputs).filter(binding => binding.kind === 'reference').map(binding => (binding as Extract<FormulaBinding, { kind: 'reference' }>).ref))].map(ref => {
          return <label key={ref}>{ref}<input aria-label={`Sample ${ref}`} value={samples[ref] ?? ''} onChange={event => setSamples({ ...samples, [ref]: event.target.value })} /></label>;
        })}
        <button type="button" onClick={() => void testFormula()}>Run test</button>
        {test?.error && <p role="alert">{test.error}</p>}
        {test?.output !== undefined && <output>Calculated output: {String(test.output)}{test.durationMs !== undefined ? ` (${test.durationMs} ms)` : ''}</output>}
      </div>
    </>}
    {rowTab && <p className="fb-help">Each {rowTab.title} row is calculated independently.</p>}
    {codeLanguage && <CodeEditorPanel open={codeOpen} onClose={() => setCodeOpen(false)} organizationId={organizationId ?? ''} language={codeLanguage} source={codeSource}
      authoringMode={authoringMode} onModeChange={mode => { setAuthoringMode(mode); setCodeSource(mode === 'easy' ? 'return amount;' : 'function calculate(input) {\n  return input.fields.amount;\n}'); setPassed(false); }}
      onSuggestInputs={inputs => { const keys = inputs.map(item => item.key); const fieldKeys = codeFields.map(item => item.ref.split('.').at(-1) ?? '');
        setSelectedKeys(current => [...new Set([...current, ...keys.filter(key => fieldKeys.includes(key))])]);
        setVariableKeys(current => [...new Set([...current.split(',').map(item => item.trim()).filter(Boolean), ...keys.filter(key => !fieldKeys.includes(key))])].join(', ')); }}
      onTemplate={template => { setCodeSource(template.source); setCodeSamples(template.samples);
        const keys = Object.keys(template.samples); const fieldKeys = codeFields.map(item => item.ref.split('.').at(-1) ?? '');
        setSelectedKeys(keys.filter(key => fieldKeys.includes(key)));
        setVariableKeys(keys.filter(key => !fieldKeys.includes(key)).join(', ')); setPassed(false); }}
      onSourceChange={source => { setCodeSource(source); setPassed(false); }}
      fields={codeFields.filter(item => selectedKeys.includes(item.ref.split('.').at(-1) ?? '')).map(item => ({ key: item.ref.split('.').at(-1) ?? '', label: item.label, scope: item.scope }))}
      variables={variableKeys.split(',').map(value => value.trim()).filter(Boolean).map(key => ({ key, label: key, scope: 'variable' }))} samples={codeSamples} onSampleChange={(key, value) => { setCodeSamples(current => ({ ...current, [key]: value })); setPassed(false); }}
      onTest={testCodeDraft} onSave={async () => { await saveCodeDraft(); }} onPublish={publishCodeDraft} canPublish={passed && Boolean(draftVersionId)}>
      <label className="block text-sm">Formula name<input className="mt-1 w-full rounded border p-2" value={codeName} onChange={event => setCodeName(event.target.value)} /></label>
      <fieldset className="space-y-1 text-sm"><legend className="font-semibold">Input fields</legend>{codeFields.map(item => { const key = item.ref.split('.').at(-1) ?? ''; return <label key={item.ref} className="block"><input type="checkbox" checked={selectedKeys.includes(key)} onChange={event => { setSelectedKeys(current => event.target.checked ? [...current, key] : current.filter(value => value !== key)); setPassed(false); }} /> {item.label} ({key})</label>; })}</fieldset>
      <label className="block text-sm">Variable names (comma separated)<input className="mt-1 w-full rounded border p-2" value={variableKeys} onChange={event => { setVariableKeys(event.target.value); setPassed(false); }} placeholder="threshold, rate" /></label>
      <fieldset className="space-y-2 text-sm"><legend className="font-semibold">Rounding policy (confirm before real use)</legend><label className="block">Policy ID<input className="mt-1 w-full rounded border p-2" value={policy.id} onChange={event => { setPolicy({ ...policy, id: event.target.value }); setPassed(false); }} /></label><label className="block">Decimal places<input type="number" min="0" max="20" className="mt-1 w-full rounded border p-2" value={policy.scale} onChange={event => { setPolicy({ ...policy, scale: event.target.value }); setPassed(false); }} /></label><label className="block">Rounding<select className="mt-1 w-full rounded border p-2" value={policy.rounding} onChange={event => { setPolicy({ ...policy, rounding: event.target.value }); setPassed(false); }}><option value="">Choose rounding method</option><option value="half-up">Half up</option><option value="half-even">Half even</option><option value="down">Down</option><option value="floor">Floor</option><option value="ceil">Ceil</option></select></label></fieldset>
    </CodeEditorPanel>}
  </section>;
}

