"use client";

import type { FormSchemaV1 } from '@field/form-engine';
import { normalizeWorkflowDefinition } from '@field/form-engine';
import type { RecordActivityEntry } from '@/lib/forms/record-activity';

export function RecordStatusPath({ schema, status, stageName }: { schema: FormSchemaV1; status: string; stageName?: string }) {
  const workflow = normalizeWorkflowDefinition(schema.workflow);
  const stages = workflow?.steps.filter(step => step.type === 'approval').map(step => step.name) ?? [];
  const steps = ['Draft', 'Submitted', ...stages, 'Approved'];
  if (status === 'rejected') steps.push('Rejected');
  if (status === 'withdrawn') steps.push('Withdrawn');
  const active = status === 'draft' ? 0 : status === 'approved' ? steps.indexOf('Approved')
    : status === 'rejected' || status === 'withdrawn' ? steps.length - 1
      : status === 'pending_approval' && stageName ? Math.max(2, steps.indexOf(stageName)) : 1;
  return <StatusPath steps={steps} active={active} />;
}

export function StatusPath({ steps, active }: { steps: string[]; active: number }) {
  return <nav aria-label="Record status" className="overflow-x-auto border-b border-slate-200 bg-white px-5 py-3">
    <ol className="flex min-w-max items-center gap-2 text-xs">{steps.map((step, index) => <li key={`${index}-${step}`} aria-current={index === active ? 'step' : undefined}
      className={`rounded px-3 py-1.5 font-semibold ${index === active ? 'bg-blue-700 text-white' : index < active ? 'bg-blue-50 text-blue-800' : 'bg-slate-100 text-slate-500'}`}>
      {index > 0 && <span aria-hidden="true" className="mr-2">›</span>}{step}
    </li>)}</ol>
  </nav>;
}

export function RecordActivityPanel({ entries, loading, note, onNoteChange, onLogNote, saving, error }: {
  entries: RecordActivityEntry[]; loading: boolean; note: string; onNoteChange: (value: string) => void;
  onLogNote: () => void; saving: boolean; error?: string | null;
}) {
  return <aside aria-label="Record activity" className="min-w-0 border border-slate-200 bg-white p-4 lg:sticky lg:top-0 lg:self-start">
    <h3 className="text-sm font-bold text-slate-900">Activity</h3>
    <div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={saving || !note.trim()} onClick={onLogNote}
      className="rounded bg-blue-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">{saving ? 'Saving…' : 'Log note'}</button>
      <button type="button" disabled title="Messaging is not available yet" className="rounded border border-slate-300 px-3 py-2 text-xs text-slate-500">Send message</button></div>
    <label className="mt-3 block text-xs font-medium text-slate-700">Internal note
      <textarea value={note} onChange={event => onNoteChange(event.target.value)} maxLength={2000} rows={3}
        className="mt-1 w-full rounded border border-slate-300 p-2 text-sm" placeholder="Add an internal update for this record" />
    </label>
    {error && <p role="alert" className="mt-2 text-xs text-red-700">{error}</p>}
    {loading ? <p className="mt-4 text-xs text-slate-500">Loading activity…</p> : entries.length === 0
      ? <p className="mt-4 text-xs text-slate-500">No activity recorded yet.</p>
      : <ol className="mt-4 space-y-4 border-l border-slate-200 pl-3">{entries.map(entry => <li key={entry.id} className="relative text-xs">
        <span className="absolute -left-[22px] flex h-5 w-5 items-center justify-center rounded-full bg-blue-100 font-bold text-blue-800" aria-hidden="true">{entry.actor.slice(0, 1).toUpperCase()}</span>
        <div className="flex flex-wrap justify-between gap-1"><strong className="text-slate-900">{entry.actor}</strong><time className="text-slate-500" dateTime={entry.at}>{new Date(entry.at).toLocaleString()}</time></div>
        <p className="mt-1 whitespace-pre-wrap text-slate-700">{entry.text}</p>
      </li>)}</ol>}
  </aside>;
}
