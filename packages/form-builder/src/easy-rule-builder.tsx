"use client";
import React, { useState } from 'react';

type Rule = { field: string; operator: string; value: string; result: string; resultKind: 'value' | 'formula' };
const operators = ['>', '>=', '<', '<=', '===', '!=='];
const identifier = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
const empty = (): Rule => ({ field: '', operator: '>', value: '', result: '', resultKind: 'value' });

export function parseGeneratedRules(source: string): { rules: Rule[]; otherwise: string } | null {
  const marker = /^\/\/ EASY_RULES:([^\n]+)\n/.exec(source);
  if (!marker) return null;
  try {
    const data = JSON.parse(decodeURIComponent(marker[1])) as { rules?: Rule[]; otherwise?: string; body?: string };
    if (!Array.isArray(data.rules) || typeof data.otherwise !== 'string' || source.slice(marker[0].length) !== data.body) return null;
    return { rules: data.rules, otherwise: data.otherwise };
  } catch { return null; }
}

export function EasyRuleBuilder({ source, inputs, onGenerate }: { source: string; inputs: string[]; onGenerate: (code: string) => void }) {
  const [initial] = useState(() => parseGeneratedRules(source));
  const [rules, setRules] = useState<Rule[]>(initial?.rules ?? [empty()]);
  const [otherwise, setOtherwise] = useState(initial?.otherwise ?? '0');
  const [error, setError] = useState('');
  const change = (index: number, next: Rule) => setRules(current => current.map((item, i) => i === index ? next : item));
  const generate = () => {
    for (const row of rules) {
      if (!identifier.test(row.field) || !inputs.includes(row.field)) { setError('Choose a declared input for every condition.'); return; }
      if (!operators.includes(row.operator) || (!decimal.test(row.value) && !['true', 'false'].includes(row.value))) { setError('Enter a decimal or yes/no comparison value.'); return; }
      if (!row.result.trim()) { setError('Enter a result for every condition.'); return; }
      if (row.resultKind === 'value' && !decimal.test(row.result)) { setError('A fixed result must be a decimal. Choose Formula to use an expression.'); return; }
    }
    if (!decimal.test(otherwise)) { setError('Enter a decimal Else result.'); return; }
    const body = rules.map((row, index) => `${index ? 'else ' : ''}if (${row.field} ${row.operator} ${row.value}) { return ${row.result}; }`).join('\n');
    const generated = `${body}\nelse { return ${otherwise}; }`;
    const marker = `// EASY_RULES:${encodeURIComponent(JSON.stringify({ rules, otherwise, body: generated }))}`;
    onGenerate(`${marker}\n${generated}`);
    setError('');
  };
  return <details className="rounded border border-blue-200 bg-white p-2 text-sm"><summary className="cursor-pointer font-semibold text-blue-900">If / Else if / Else rule builder</summary>
    <p className="mt-1 text-xs text-slate-600">Create conditions visually, then open the generated code in the editor. Only code generated here can reopen as editable rules.</p>
    {rules.map((row, index) => <div key={index} className="mt-2 grid gap-1 rounded border border-slate-200 p-2">
      <strong>{index ? 'Else if' : 'If'}</strong>
      <div className="grid grid-cols-3 gap-1"><select aria-label={`Rule ${index + 1} input`} value={row.field} onChange={event => change(index, { ...row, field: event.target.value })}><option value="">Choose input</option>{inputs.map(input => <option key={input} value={input}>{input}</option>)}</select>
        <select aria-label={`Rule ${index + 1} operator`} value={row.operator} onChange={event => change(index, { ...row, operator: event.target.value })}>{operators.map(op => <option key={op} value={op}>{op}</option>)}</select>
        <input aria-label={`Rule ${index + 1} compare value`} placeholder="Compare with" value={row.value} onChange={event => change(index, { ...row, value: event.target.value })} /></div>
      <div className="grid grid-cols-2 gap-1"><select aria-label={`Rule ${index + 1} result kind`} value={row.resultKind} onChange={event => change(index, { ...row, resultKind: event.target.value as Rule['resultKind'] })}><option value="value">Fixed value</option><option value="formula">Formula</option></select>
        <input aria-label={`Rule ${index + 1} result`} placeholder={row.resultKind === 'formula' ? 'e.g. percent(basic, rate)' : 'e.g. 100'} value={row.result} onChange={event => change(index, { ...row, result: event.target.value })} /></div>
    </div>)}
    <button type="button" className="mt-2 text-blue-700 underline" onClick={() => setRules(current => [...current, empty()])}>Add Else if</button>
    <label className="mt-2 block">Else result<input aria-label="Else result" className="ml-2 rounded border p-1" value={otherwise} onChange={event => setOtherwise(event.target.value)} /></label>
    {error && <p role="alert" className="text-red-700">{error}</p>}
    <button type="button" className="mt-2 rounded bg-blue-700 px-2 py-1 text-white" onClick={generate}>Generate code</button>
  </details>;
}
