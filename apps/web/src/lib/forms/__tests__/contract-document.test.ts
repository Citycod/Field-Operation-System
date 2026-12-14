import { describe, expect, it } from 'vitest';
import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { validatePublishableSchema } from '@field/form-engine';
import type { FormRepository } from '../../repositories/form-repository';
import type { SubmissionRepository } from '../../repositories/submission-repository';
import type { MembershipRepository } from '../../repositories/membership-repository';
import { ContractDocumentService, renderContractPdf } from '../../documents/contract-document-service';
import { buildContractFormSchema } from '../contract-form-schema';

const org = '12000000-0000-4000-a000-000000000001';
const employee = '32000000-0000-4000-a000-000000000001';
const schema = buildContractFormSchema('employment_contract_test');
const fields = { employee_membership_id: employee, employee_name: 'Ada Example', job_title: 'Site Manager',
  work_location: 'Lagos', start_date: '2027-01-01', monthly_salary: '250000.00', terms_note: 'Synthetic terms only.' };

describe('versioned employment contract', () => {
  it('validates placeholder references against the published schema', () => {
    expect(validatePublishableSchema(schema).errors).toEqual([]);
    const invalid = structuredClone(schema);
    invalid.settings.documentTemplate!.body += '\n{{unknown_field}}';
    expect(validatePublishableSchema(invalid).errors.some(issue => issue.code === 'BROKEN_DOCUMENT_PLACEHOLDER')).toBe(true);
  });
  it('renders a dummy PDF with version and sample mark, and drafts with payment warning', () => {
    const sample = renderContractPdf(schema, fields, 'approved', 'v1', true);
    const text = Buffer.from(sample).toString('latin1');
    expect(text).toMatch(/^%PDF-1\.4/);
    expect(text).toContain('SAMPLE CONTRACT - TEST FIGURES');
    expect(text).toContain('Ada Example');
    expect(text).toContain('Template version: v1');
    const xref = Number(text.match(/startxref\n(\d+)/)?.[1]);
    expect(text.slice(xref, xref + 4)).toBe('xref');
    const draft = Buffer.from(renderContractPdf(schema, fields, 'pending_approval', 'v1')).toString('latin1');
    expect(draft).toContain('DRAFT - NOT FOR PAYMENT');
    if (process.env.FIELDOPS_WRITE_DEMO_PDF === '1') {
      const path = resolve(process.cwd(), '../../docs/demo/sample-contract.pdf');
      if (existsSync(path)) throw new Error('Demo contract already exists; refusing to overwrite it.');
      writeFileSync(path, sample);
    }
  });
  it('rejects missing salary and missing placeholders', () => {
    expect(() => renderContractPdf(schema, { ...fields, monthly_salary: '' }, 'approved', 'v1')).toThrow('DOCUMENT_INVALID');
    expect(() => renderContractPdf(schema, { ...fields, employee_name: '' }, 'approved', 'v1')).toThrow('DOCUMENT_INVALID');
  });
  it('restricts employee PDF access to their own submitted contract', async () => {
    const submission = { id: 'submission-1', organization_id: org, form_id: 'form-1', form_version_id: 'version-1',
      submitted_at: '2026-12-14T12:00:00Z', status: 'approved', data_jsonb: { fields } };
    const version = { id: 'version-1', organization_id: org, form_id: 'form-1', status: 'published', version_number: 1, schema_jsonb: schema };
    const submissions = { getSubmissionById: async () => submission } as unknown as SubmissionRepository;
    const forms = { getVersionById: async () => version } as unknown as FormRepository;
    let membershipId = employee;
    const memberships = { findUserMembershipInOrg: async () => ({ id: membershipId, organization_id: org, status: 'active', role_key: 'employee' }) } as unknown as MembershipRepository;
    const service = new ContractDocumentService(submissions, forms, memberships);
    expect((await service.generate('user-1', org, submission.id)).length).toBeGreaterThan(500);
    membershipId = 'different-member';
    await expect(service.generate('user-2', org, submission.id)).rejects.toThrow('DOCUMENT_FORBIDDEN');
  });
});
