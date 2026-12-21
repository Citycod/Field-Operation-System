'use client';

import { use, useCallback, useEffect, useState } from 'react';
import { FormRenderer, type RendererValue } from '@field/form-renderer';
import { useAuth } from '@/lib/auth/auth-context';
import { useCompanyPresentation } from '@/lib/forms/use-company-presentation';
import { currentUserDefaultFields } from '@/lib/forms/current-user-defaults';
import type { CodeCalculationRequest, FormSchemaV1 } from '@field/form-engine';
import '@field/form-renderer/styles.css';

type Published = { form: { title: string }; publishedVersion: { id: string; schema_jsonb: FormSchemaV1 } };

export default function FillFormPage({ params }: { params: Promise<{ formId: string }> }) {
  const { formId } = use(params);
  const { activeOrganization, memberships, user } = useAuth();
  const org = activeOrganization?.id;
  const company = useCompanyPresentation(org, activeOrganization?.name);
  const [published, setPublished] = useState<Published | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const [uploadedIds, setUploadedIds] = useState<string[]>([]);
  const [profileDefaults, setProfileDefaults] = useState<{ department?: string; employeeReference?: string; phone?: string } | null>(null);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [formValue, setFormValue] = useState<RendererValue | null>(null);
  const [draftNotice, setDraftNotice] = useState('');
  const runCode = useCallback(async (request: CodeCalculationRequest): Promise<string | boolean> => {
    if (!org) throw new Error('Select an organization to calculate.');
    const response = await fetch('/api/formulas/test-code', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ organizationId: org, versionId: request.version.id, inputs: request.inputs }) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error ?? 'Calculation failed.');
    return data.value;
  }, [org]);
  useEffect(() => {
    if (!org) return;
    let active = true;
    fetch(`/api/forms/${formId}/published?organizationId=${org}&action=fill`).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'Form unavailable.');
      if (active) setPublished(data);
    }).catch(caught => { if (active) setError(caught.message); });
    return () => { active = false; };
  }, [formId, org]);

  useEffect(() => {
    if (!org || !published || !user) return;
    let active = true;
    const existingDraftId = new URLSearchParams(window.location.search).get('draftId');
    void (async () => {
      const profileResponse = await fetch(`/api/organizations/${encodeURIComponent(org)}/me/form-defaults`);
      const profile = profileResponse.ok ? await profileResponse.json() as typeof profileDefaults : {};
      if (!active) return;
      setProfileDefaults(profile);
      const initial: RendererValue = { fields: currentUserDefaultFields(published.publishedVersion.schema_jsonb, user, profile ?? {}),
        details: {}, notes: {}, documents: {} };
      if (existingDraftId) {
        const response = await fetch(`/api/submissions/${encodeURIComponent(existingDraftId)}?organizationId=${encodeURIComponent(org)}`);
        const body = await response.json();
        if (!response.ok || body.submission?.status !== 'draft' || body.submission?.form_id !== formId) {
          if (active) setError(body.error ?? 'Draft is unavailable or already submitted.');
          return;
        }
        if (body.submission.form_version_id !== published.publishedVersion.id) {
          if (active) setError('A newer form version was published. This draft needs review before submission.');
          return;
        }
        if (active) { setDraftId(existingDraftId); setFormValue(body.rendererValue as RendererValue); setDraftNotice('Draft reopened.'); }
      } else if (active) setFormValue(initial);
    })().catch(reason => { if (active) setError(reason instanceof Error ? reason.message : 'Form could not be prepared.'); });
    return () => { active = false; };
  }, [org, published, user, formId]);

  async function preparePayload(values: RendererValue) {
    if (!org || !published) throw new Error('Select a company and published form.');
    const fields: Record<string, unknown> = { ...values.fields };
    const savedUploads: string[] = [];
    const schema = published.publishedVersion.schema_jsonb;
    const uploadFile = async (fieldKey: string, file: File) => {
      const form = new FormData();
      form.set('organizationId', org); form.set('fieldKey', fieldKey); form.set('file', file);
      const response = await fetch(`/api/forms/${formId}/uploads`, { method: 'POST', body: form });
      const upload = await response.json();
      if (!response.ok) throw new Error(upload.error ?? 'File upload failed.');
      savedUploads.push(upload.uploadId);
      return upload.uploadId as string;
    };
    const definitions = [...schema.header.sections.flatMap(section => section.fields),
      ...schema.tabs.flatMap(tab => tab.type === 'form' ? tab.sections.flatMap(section => section.fields) : [])];
    for (const field of definitions.filter(item => item.type === 'file')) {
      const current = fields[field.key];
      if (!Array.isArray(current) || !current.length) continue;
      const selected = current[0] as { file?: File; uploadId?: string };
      if (selected.file instanceof File) fields[field.key] = [{ uploadId: await uploadFile(field.key, selected.file) }];
      else if (typeof selected.uploadId !== 'string') throw new Error(`Choose a file for ${field.label}.`);
    }
    const documents: Array<{ tabKey: string; uploadId: string }> = [];
    for (const tab of schema.tabs.filter(item => item.type === 'documents')) {
      for (const file of values.documents[tab.key] ?? []) {
        const uploadId = file.file instanceof File ? await uploadFile(tab.key, file.file) : file.uploadId;
        if (typeof uploadId !== 'string') throw new Error(`Choose an attachment for ${tab.title}.`);
        documents.push({ tabKey: tab.key, uploadId });
      }
    }
    return { fields, details: values.details, notes: values.notes, documents, savedUploads };
  }

  async function saveDraft() {
    if (!org || !published || !formValue || busy) return;
    setBusy(true); setError(''); setDraftNotice('');
    try {
      const payload = await preparePayload(formValue);
      const response = await fetch(`/api/forms/${formId}/submission-drafts`, { method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organizationId: org, draftId, ...payload }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'Draft could not be saved.');
      setDraftId(data.draftId);
      window.history.replaceState(null, '', `/forms/${formId}/fill?draftId=${encodeURIComponent(data.draftId)}`);
      setDraftNotice('Draft saved. You can reopen it from Submissions.');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Draft could not be saved.'); }
    finally { setBusy(false); }
  }

  async function submit(values: RendererValue) {
    if (!org || !published || busy) return;
    setBusy(true); setError('');
    try {
      const payload = await preparePayload(values);
      const response = await fetch(`/api/forms/${formId}/submissions`, { method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organizationId: org, draftId, ...payload }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'Submission failed.');
      setResult(data.submission?.reference_number ?? data.submission?.id ?? 'Submitted');
      setUploadedIds(payload.savedUploads);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Submission failed.'); }
    finally { setBusy(false); }
  }

  return <main className="mx-auto max-w-7xl space-y-4 p-4">
    <h1 className="text-xl font-semibold">{published?.form.title ?? 'Form'}</h1>
    {published && <p className="text-sm text-slate-600">PDF, PNG or JPEG files, up to 5 MB each.</p>}
    {error && <p role="alert" className="border border-red-300 bg-red-50 p-3 text-red-800">{error}</p>}
    {draftNotice && <p role="status" className="border border-blue-200 bg-blue-50 p-3 text-blue-900">{draftNotice}</p>}
    {result ? <div role="status" className="border border-blue-300 bg-blue-50 p-3">Submitted: {result}
        {uploadedIds.map(id => <button className="ml-3 text-blue-700 underline" key={id} type="button" onClick={async () => {
          try { const response = await fetch(`/api/files/${id}`); const data = await response.json();
            if (!response.ok) throw new Error(data.error ?? 'File unavailable.'); window.open(data.url, '_blank', 'noopener,noreferrer');
          } catch (caught) { setError(caught instanceof Error ? caught.message : 'File unavailable.'); }
        }}>Open receipt</button>)}
      </div>
      : published && formValue ? <fieldset disabled={busy}><FormRenderer schema={published.publishedVersion.schema_jsonb}
        value={formValue} onChange={setFormValue}
        company={company} document={{ status: 'Draft' }}
        actions={{ canSaveDraft: true, onSaveDraft: () => void saveDraft() }}
        runCode={runCode} onSubmit={value => void submit(value)} /></fieldset>
      : !error ? <p>Loading form…</p> : null}
    {busy && <p role="status">Uploading and submitting…</p>}
  </main>;
}
