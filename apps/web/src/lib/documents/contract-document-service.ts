import { isDecimalInput, type FormSchemaV1 } from '@field/form-engine';
import type { FormRepository } from '../repositories/form-repository';
import type { SubmissionRepository } from '../repositories/submission-repository';
import type { MembershipRepository } from '../repositories/membership-repository';
import { hasPermission } from '../permissions/permissions';
import { simplePdf } from './simple-pdf';

function documentError(code: string, message: string): never { throw new Error(`${code}: ${message}`); }

export function renderContractPdf(schema: FormSchemaV1, fields: Record<string, unknown>, status: string,
  formVersion: string, sample = false): Uint8Array {
  const template = schema.settings?.documentTemplate;
  if (!template || template.kind !== 'employment_contract')
    return documentError('DOCUMENT_NOT_FOUND', 'Published employment contract template is unavailable.');
  if (typeof fields.monthly_salary !== 'string' || !isDecimalInput(fields.monthly_salary))
    return documentError('DOCUMENT_INVALID', 'Contract salary must be a stored decimal string.');
  const text = template.body.replace(/{{\s*([^{}]+?)\s*}}/g, (_match, key: string) => {
    const value = fields[key];
    if (typeof value !== 'string' || !value.trim() || value.length > 1000)
      return documentError('DOCUMENT_INVALID', `Required contract value ${key} is missing or invalid.`);
    return value;
  });
  if (text.includes('{{') || text.includes('}}')) return documentError('DOCUMENT_INVALID', 'Contract template has an incomplete placeholder.');
  const lines = text.split(/\r?\n/).flatMap(line => {
    if (!line.trim()) return [''];
    const words = line.split(/\s+/); const wrapped: string[] = []; let current = '';
    for (const word of words) {
      if (word.length > 95) return documentError('DOCUMENT_INVALID', 'Contract contains a word too long for the PDF.');
      if (current && `${current} ${word}`.length > 95) { wrapped.push(current); current = word; }
      else current = current ? `${current} ${word}` : word;
    }
    if (current) wrapped.push(current);
    return wrapped;
  });
  const header = sample ? 'SAMPLE CONTRACT - TEST FIGURES' : status === 'approved' ? template.title : 'DRAFT - NOT FOR PAYMENT';
  return simplePdf([header, `Template version: ${formVersion}`,
    status === 'approved' && !sample ? 'Internal approval only; signatures are not recorded here.' : '', '', ...lines]);
}

export class ContractDocumentService {
  constructor(private readonly submissions: Pick<SubmissionRepository, 'getSubmissionById'>,
    private readonly forms: Pick<FormRepository, 'getVersionById'>,
    private readonly memberships: Pick<MembershipRepository, 'findUserMembershipInOrg'>) {}

  async generate(actorId: string, organizationId: string, submissionId: string): Promise<Uint8Array> {
    const membership = await this.memberships.findUserMembershipInOrg(actorId, organizationId);
    if (!membership || membership.organization_id !== organizationId || membership.status !== 'active')
      return documentError('DOCUMENT_FORBIDDEN', 'Active organization membership is required.');
    const submission = await this.submissions.getSubmissionById(submissionId, organizationId);
    if (!submission || submission.organization_id !== organizationId)
      return documentError('DOCUMENT_NOT_FOUND', 'Contract submission not found.');
    const version = await this.forms.getVersionById?.(submission.form_version_id, organizationId);
    if (!version || version.organization_id !== organizationId || version.form_id !== submission.form_id || version.status !== 'published')
      return documentError('DOCUMENT_NOT_FOUND', 'Published contract form version not found.');
    const schema = version.schema_jsonb;
    const template = schema.settings?.documentTemplate;
    if (!template || template.kind !== 'employment_contract')
      return documentError('DOCUMENT_NOT_FOUND', 'Contract template not found.');
    const fields = submission.data_jsonb?.fields as Record<string, unknown> | undefined;
    if (!fields || typeof fields !== 'object' || Array.isArray(fields))
      return documentError('DOCUMENT_INVALID', 'Stored contract values are missing.');
    if (!hasPermission(membership.role_key, 'forms.publish')) {
      if (!submission.submitted_at || fields[template.recipientFieldKey] !== membership.id)
        return documentError('DOCUMENT_FORBIDDEN', 'Employees may read only their own submitted contracts.');
    }
    return renderContractPdf(schema, fields, submission.status, `v${version.version_number}`);
  }
}
