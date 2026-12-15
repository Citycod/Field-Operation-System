import type { FormService } from '../services/form-service';
import type { SubmissionService } from '../services/submission-service';
import type { PayrollService } from '../services/payroll-service';
import { profileFromPayrollForm } from './payroll-form-link';

/** Links a published payroll profile form submission to its authoritative payroll profile. */
export async function submitPayrollProfileForm(params: {
  userId: string; organizationId: string; formId: string;
  fields: Record<string, unknown>;
  forms: FormService; submissions: SubmissionService; payroll: PayrollService;
}) {
  const authorized = await params.forms.authorizeFormAction({ userId: params.userId, organizationId: params.organizationId,
    formId: params.formId, action: 'create_submission' });
  if (!authorized.form.key.startsWith('payroll_profile_')) throw new Error('PAYROLL_INVALID: This form is not a payroll profile form.');
  await params.payroll.assertManage(params.userId, params.organizationId);
  profileFromPayrollForm(params.fields);
  const result = await params.submissions.submitAuthenticatedForm({ userId: params.userId, organizationId: params.organizationId,
    formId: params.formId, payload: { fields: params.fields } });
  const stored = result.submission.data_jsonb.fields;
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) throw new Error('PAYROLL_INVALID: Validated submission fields are missing.');
  const payrollProfile = await params.payroll.saveProfile(params.userId, params.organizationId,
    profileFromPayrollForm(stored as Record<string, unknown>));
  return { ...result, payrollProfile };
}
