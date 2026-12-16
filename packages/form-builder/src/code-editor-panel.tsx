"use client";

import React, { useEffect, useRef, useState } from 'react';
import { basicSetup, EditorView } from 'codemirror';
import { EditorState } from '@codemirror/state';
import { javascript } from '@codemirror/lang-javascript';
import { linter, lintGutter, type Diagnostic } from '@codemirror/lint';
import { autocompletion, type CompletionContext } from '@codemirror/autocomplete';

export type CodeInput = { key: string; label: string; scope?: string };
export type CodeTest = { result?: string; error?: string; durationMs?: number };
export type CodeLanguage = 'javascript' | 'typescript';

export const codeTemplates: Record<string, string> = {
  gross: `// Gross salary: supply basic and allowances as decimal strings.\nfunction calculate(input) {\n  return new Decimal(input.fields.basic).plus(input.fields.allowances).toString();\n}`,
  tax: `// Example band structure only. Supply approved thresholds and rates as inputs.\nfunction calculate(input) {\n  const income = new Decimal(input.fields.income);\n  const threshold = new Decimal(input.variables.threshold);\n  if (income.lessThanOrEqualTo(threshold)) {\n    return '0';\n  } else {\n    return income.minus(threshold).times(input.variables.rate).toString();\n  }\n}`,
  bonus: `// Percentage bonus: rate must be supplied by the business.\nfunction calculate(input) {\n  return new Decimal(input.fields.basic).times(input.variables.rate).div(100).toString();\n}`,
  allowance: `// Conditional allowance with a business supplied eligibility flag.\nfunction calculate(input) {\n  if (input.variables.eligible) {\n    return new Decimal(input.fields.allowance).toString();\n  } else {\n    return '0';\n  }\n}`,
};

type Props = {
  organizationId: string;
  open: boolean;
  onClose: () => void;
  language: CodeLanguage;
  source: string;
  onSourceChange: (source: string) => void;
  fields: CodeInput[];
  variables: CodeInput[];
  samples: Record<string, string>;
  onSampleChange: (key: string, value: string) => void;
  onTest: () => Promise<CodeTest>;
  onSave: () => Promise<void>;
  onPublish?: () => Promise<void>;
  canPublish?: boolean;
  disabled?: boolean;
  children?: React.ReactNode;
};

export function CodeEditorPanel(props: Props) {
  const { open, language, source, fields, variables } = props;
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const current = useRef(props);
  current.current = props;
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const [test, setTest] = useState<CodeTest | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');

  useEffect(() => {
    if (!open || !host.current) return;
    let active = true;
    const completion = (context: CompletionContext) => {
      const match = context.matchBefore(/(?:input\.(?:fields|variables)\.|Decimal\.)[\w]*/);
      if (!match) return null;
      const prefix = match.text;
      const options = prefix.startsWith('input.fields.') ? fields.map(item => ({ label: item.key, detail: item.label, type: 'property' }))
        : prefix.startsWith('input.variables.') ? variables.map(item => ({ label: item.key, detail: item.label, type: 'property' }))
        : ['plus', 'minus', 'times', 'div', 'toDecimalPlaces', 'toString', 'lessThan', 'lessThanOrEqualTo', 'greaterThan', 'greaterThanOrEqualTo', 'equals'].map(label => ({ label, type: 'method' }));
      return { from: match.from + prefix.lastIndexOf('.') + 1, options };
    };
    const editor = new EditorView({ parent: host.current, state: EditorState.create({ doc: source, extensions: [
      basicSetup, javascript({ typescript: language === 'typescript' }), lintGutter(),
      autocompletion({ override: [completion] }),
      linter(async value => {
        try {
          const response = await fetch('/api/formulas/lint-code', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ organizationId: current.current.organizationId, source: value.state.doc.toString(), language, fields: fields.map(item => item.key), variables: variables.map(item => item.key) }) });
          if (!response.ok) return [];
          const body = await response.json() as { diagnostics?: Diagnostic[] };
          const result = body.diagnostics ?? [];
          if (active) setDiagnostics(result);
          return result;
        } catch { return []; }
      }, { delay: 350 }),
      EditorView.updateListener.of(update => {
        if (update.docChanged) { current.current.onSourceChange(update.state.doc.toString()); setTest(null); }
      }),
      EditorView.theme({ '&': { height: '100%', fontSize: '13px' }, '.cm-scroller': { overflow: 'auto' }, '.cm-content': { minHeight: '25rem' }, '.cm-gutters': { backgroundColor: '#eff6ff', color: '#475569' } }),
      EditorView.domEventHandlers({ keydown: event => {
        if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); void runTest(); return true; }
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); void runSave(); return true; }
        return false;
      } }),
    ] }) });
    view.current = editor;
    return () => { active = false; editor.destroy(); view.current = null; };
  // Source changes are sent through the editor listener; remount only for language or input-browser changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, language, fields.map(item => item.key).join('|'), variables.map(item => item.key).join('|')]);

  async function runTest() {
    setBusy(true); setActionError('');
    try { setTest(await current.current.onTest()); }
    catch (error) { setTest({ error: error instanceof Error ? error.message : 'Test failed.' }); }
    finally { setBusy(false); }
  }
  async function runSave() {
    setBusy(true); setActionError('');
    try { await current.current.onSave(); }
    catch (error) { setActionError(error instanceof Error ? error.message : 'Save failed.'); }
    finally { setBusy(false); }
  }
  async function runPublish() {
    if (!current.current.onPublish || !current.current.canPublish) return;
    setBusy(true); setActionError('');
    try { await current.current.onPublish(); }
    catch (error) { setActionError(error instanceof Error ? error.message : 'Publish failed.'); }
    finally { setBusy(false); }
  }
  function insert(value: string) {
    const editor = view.current;
    if (!editor) return;
    const { from, to } = editor.state.selection.main;
    editor.dispatch({ changes: { from, to, insert: value }, selection: { anchor: from + value.length } });
    editor.focus();
  }
  function useTemplate(key: string) {
    const editor = view.current;
    if (!editor || !codeTemplates[key]) return;
    editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: codeTemplates[key] } });
    editor.focus();
  }
  if (!open) return null;
  return <div role="dialog" aria-modal="true" aria-label={`${language === 'typescript' ? 'TypeScript' : 'JavaScript'} code editor`} className="fixed inset-0 z-[100] flex flex-col bg-slate-100 text-slate-900">
    <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3">
      <div><h2 className="text-lg font-semibold text-blue-900">Write {language === 'typescript' ? 'TypeScript' : 'JavaScript'} formula</h2><p className="text-xs text-slate-500">Ctrl+Enter test · Ctrl+S save draft</p></div>
      <div className="flex items-center gap-2"><label className="text-sm">Starter template <select aria-label="Starter template" className="ml-2 rounded border border-slate-300 p-2" defaultValue="" onChange={event => { if (event.target.value) useTemplate(event.target.value); event.target.value = ''; }}><option value="">Choose…</option><option value="gross">Gross salary</option><option value="tax">Tax by bands (if/else)</option><option value="bonus">Percentage bonus</option><option value="allowance">Conditional allowance</option></select></label><button type="button" className="rounded border px-3 py-2" onClick={props.onClose}>Close</button></div>
    </header>
    <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]">
      <section aria-label="Code" className="min-h-[45vh] overflow-hidden border-r border-slate-200 bg-white"><div ref={host} className="h-full" /></section>
      <aside className="space-y-4 overflow-y-auto p-4 lg:max-h-full">
        {props.children}
        <section><h3 className="font-semibold">Inputs</h3><p className="text-xs text-slate-500">Click an input to insert it at the cursor.</p>
          {fields.map(item => <button key={`field-${item.key}`} type="button" className="mt-1 block w-full rounded border bg-white px-2 py-1 text-left text-sm hover:border-blue-500" onClick={() => insert(`input.fields.${item.key}`)}>{item.label} <code className="text-xs text-blue-700">input.fields.{item.key}</code></button>)}
          {variables.map(item => <button key={`variable-${item.key}`} type="button" className="mt-1 block w-full rounded border bg-white px-2 py-1 text-left text-sm hover:border-blue-500" onClick={() => insert(`input.variables.${item.key}`)}>{item.label} <code className="text-xs text-blue-700">input.variables.{item.key}</code></button>)}
        </section>
        <section className="space-y-2"><h3 className="font-semibold">Sample values</h3>{[...fields, ...variables].map(item => <label key={`${item.scope ?? 'input'}-${item.key}`} className="block text-sm">{item.label}<input aria-label={`Sample ${item.key}`} className="mt-1 w-full rounded border border-slate-300 bg-white p-2" value={props.samples[item.key] ?? ''} onChange={event => props.onSampleChange(item.key, event.target.value)} /></label>)}</section>
        <div className="flex flex-wrap gap-2"><button type="button" className="rounded bg-blue-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50" disabled={busy || props.disabled} onClick={() => void runTest()}>Test</button><button type="button" className="rounded border border-blue-700 bg-white px-3 py-2 text-sm font-semibold text-blue-700 disabled:opacity-50" disabled={busy || props.disabled} onClick={() => void runSave()}>Save draft</button>{props.onPublish && <button type="button" className="rounded border border-blue-700 px-3 py-2 text-sm disabled:opacity-50" disabled={busy || !props.canPublish} onClick={() => void runPublish()}>Publish</button>}</div>
        {test?.result !== undefined && <output className="block rounded border border-blue-200 bg-blue-50 p-2 text-sm">Result: {test.result}{test.durationMs !== undefined ? ` · ${test.durationMs} ms` : ''}</output>}
        {(test?.error || actionError) && <p role="alert" className="text-sm text-red-700">{test?.error || actionError}</p>}
        {!!diagnostics.length && <section aria-label="Code errors" className="space-y-1 text-sm text-red-700"><h3 className="font-semibold">Code errors</h3>{diagnostics.map((item, index) => <p key={index}>Line {source.slice(0, item.from).split('\n').length}: {item.message}</p>)}</section>}
      </aside>
    </div>
  </div>;
}
