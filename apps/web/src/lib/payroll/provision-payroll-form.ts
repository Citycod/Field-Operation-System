import { validateDecimalPolicy, validatePublishableSchema, type DecimalCalculationPolicy } from '@field/form-engine';
import type { FormService } from '../services/form-service';
import type { PayrollService } from '../services/payroll-service';
import { buildPayrollProfileForm } from './payroll-profile-form';

export async function provisionPayrollInputForm(params: {
  actorId: string; organizationId: string; policy: DecimalCalculationPolicy;
  payroll: PayrollService; forms: FormService;
}) {
  await params.payroll.assertManage(params.actorId, params.organizationId);
  validateDecimalPolicy(params.policy);
  const key = `payroll_profile_${crypto.randomUUID().slice(0, 12).replaceAll('-', '')}`;
  const schema = buildPayrollProfileForm(key, params.policy);
  const validation = validatePublishableSchema(schema);
  if (!validation.valid) throw new Error(`PAYROLL_INVALID: Payroll form schema is not publishable: ${JSON.stringify(validation.errors)}`);
  const created = await params.forms.createForm({
    userId: params.actorId, organizationId: params.organizationId, key,
    title: 'Payroll input — TEST FIGURES',
    description: 'One employee per submission; statutory assessment and approval remain server controlled.',
  });
  await params.forms.saveDraft({
    userId: params.actorId, organizationId: params.organizationId,
    formId: created.form.id, versionId: created.version.id,
    schema,
    changeNote: 'Configure payroll input and preview calculations',
  });
  await params.forms.publishForm({
    userId: params.actorId, organizationId: params.organizationId,
    formId: created.form.id, versionId: created.version.id,
    changeNote: 'Publish payroll input form',
  });
  return { formId: created.form.id, versionId: created.version.id, key };
}
