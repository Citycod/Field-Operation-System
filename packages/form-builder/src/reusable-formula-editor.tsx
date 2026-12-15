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
  const config = 'calculationConfig' in field ? field.calculationConfig : undefined;
  const execution = config?.execution?.language === 'reusable' ? config.execution : undefined;
  const { formFields, rowFields, rowTab } = calculationContext(schema, field.id);
  const available = useMemo(() => [
    ...formFields.filter(f => f.id !== field.id).map(f => ({ ref: `fields.${f.key}`, label: f.label, type: f.type, scope: 'Form' })),
    ...rowFields.filter(f => f.id !== field.id).map(f => ({ ref: `row.${f.key}`, label: f.label, type: f.type, scope: 'Grid row' })),
  ], [formFields, rowFields, field.id]);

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
  </section>;
}

