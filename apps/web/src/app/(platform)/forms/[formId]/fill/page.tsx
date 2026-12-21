'use client';

import { use, useCallback, useEffect, useState } from 'react';
import { FormRenderer, type RendererValue } from '@field/form-renderer';
import { useAuth } from '@/lib/auth/auth-context';
import { useCompanyPresentation } from '@/lib/forms/use-company-presentation';
import { currentUserDefaultFields } from '@/lib/forms/current-user-defaults';
import type { CodeCalculationRequest, FormSchemaV1 } from '@field/form-engine';
import '@field/form-renderer/styles.css';

type Published = { form: { title: string }; publishedVersion: { schema_jsonb: FormSchemaV1 } };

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

  async function submit(values: RendererValue) {
    if (!org || !published || busy) return;
    setBusy(true); setError('');
    try {
      const fields: Record<string, unknown> = { ...values.fields };
      const savedUploads: string[] = [];
      const schema = published.publishedVersion.schema_jsonb;
      const definitions = [...schema.header.sections.flatMap(section => section.fields),
        ...schema.tabs.flatMap(tab => tab.type === 'form' ? tab.sections.flatMap(section => section.fields) : [])];
      for (const field of definitions.filter(item => item.type === 'file')) {
        const value = fields[field.key];
        if (!Array.isArray(value) || !value.length) continue;
        const selected = value[0] as { file?: File };
        if (!(selected.file instanceof File)) throw new Error(`Choose a file for ${field.label}.`);
        const form = new FormData();
        form.set('organizationId', org); form.set('fieldKey', field.key); form.set('file', selected.file);
        const response = await fetch(`/api/forms/${formId}/uploads`, { method: 'POST', body: form });
        const upload = await response.json();
        if (!response.ok) throw new Error(upload.error ?? 'File upload failed.');
        fields[field.key] = [{ uploadId: upload.uploadId }];
        savedUploads.push(upload.uploadId);
      }
      const documents: Array<{ tabKey: string; uploadId: string }> = [];
      for (const tab of schema.tabs.filter(item => item.type === 'documents')) {
        const selected = values.documents[tab.key] ?? [];
        for (const file of selected) {
          if (!(file.file instanceof File)) throw new Error(`Choose an attachment for ${tab.title}.`);
          const form = new FormData();
          form.set('organizationId', org); form.set('fieldKey', tab.key); form.set('file', file.file);
          const response = await fetch(`/api/forms/${formId}/uploads`, { method: 'POST', body: form });
          const upload = await response.json();
          if (!response.ok) throw new Error(upload.error ?? 'Attachment upload failed.');
          documents.push({ tabKey: tab.key, uploadId: upload.uploadId });
          savedUploads.push(upload.uploadId);
        }
      }
      const response = await fetch(`/api/forms/${formId}/submissions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organizationId: org, fields, details: values.details, notes: values.notes, documents }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'Submission failed.');
      setResult(data.submission?.reference_number ?? data.submission?.id ?? 'Submitted');
      setUploadedIds(savedUploads);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Submission failed.'); }
    finally { setBusy(false); }
  }

  return <main className="mx-auto max-w-7xl space-y-4 p-4">
    <h1 className="text-xl font-semibold">{published?.form.title ?? 'Form'}</h1>
    {published && <p className="text-sm text-slate-600">PDF, PNG or JPEG files, up to 5 MB each.</p>}
    {error && <p role="alert" className="border border-red-300 bg-red-50 p-3 text-red-800">{error}</p>}
    {result ? <div role="status" className="border border-blue-300 bg-blue-50 p-3">Submitted: {result}
        {uploadedIds.map(id => <button className="ml-3 text-blue-700 underline" key={id} type="button" onClick={async () => {
          try { const response = await fetch(`/api/files/${id}`); const data = await response.json();
            if (!response.ok) throw new Error(data.error ?? 'File unavailable.'); window.open(data.url, '_blank', 'noopener,noreferrer');
          } catch (caught) { setError(caught instanceof Error ? caught.message : 'File unavailable.'); }
        }}>Open receipt</button>)}
      </div>
      : published ? <fieldset disabled={busy}><FormRenderer schema={published.publishedVersion.schema_jsonb}
        initialValue={{ fields: currentUserDefaultFields(published.publishedVersion.schema_jsonb, user,
          memberships.find(item => item.organization_id === org && item.user_id === user?.id)?.id), details: {}, notes: {}, documents: {} }}
        company={company} document={{ status: 'Draft' }} runCode={runCode} onSubmit={value => void submit(value)} /></fieldset>
      : !error ? <p>Loading form…</p> : null}
    {busy && <p role="status">Uploading and submitting…</p>}
  </main>;
}
