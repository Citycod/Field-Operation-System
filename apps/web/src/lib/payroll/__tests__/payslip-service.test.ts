import { describe, expect, it } from 'vitest';
import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { PayrollPeriodRow, PayrollResultRow } from '@field/types';
import type { PayrollRepository } from '../contracts';
import type { MembershipRepository } from '../../repositories/membership-repository';
import { PayslipService, generateFinalizedPayslip } from '../payslip-service';

const org = '12000000-0000-4000-a000-000000000001';
const employee = '32000000-0000-4000-a000-000000000001';
const period: PayrollPeriodRow = {
  id: '52000000-0000-4000-a000-000000000001', organization_id: org,
  status: 'finalized', statutory_status: 'calculated', starts_on: '2026-11-01', ends_on: '2026-11-30',
  finalized_at: '2026-12-14T12:00:00Z', finalized_by: 'admin-a', snapshot_hash: 'a'.repeat(64),
  decimal_policy: { id: 'synthetic-test-only', scale: 2, significantDigits: 20, rounding: 'half-even', roundingStage: 'result' },
  frequency: 'monthly', currency: 'NGN', revision: 5, calculation_definition: { version: 'payroll-statutory-monthly-v1' },
  totals: { net_pay: '850.00' }, statutory_rule_versions: [], approval_instance_id: 'approval-a',
  created_by: 'admin-a', calculated_by: 'admin-a', created_at: '2026-11-01T12:00:00Z', calculated_at: '2026-12-13T12:00:00Z',
};
const result: PayrollResultRow = {
  id: 'result-a', compensation_id: 'comp-a', created_at: '2026-12-13T12:00:00Z',
  organization_id: org, period_id: period.id, membership_id: employee,
  input_snapshot: { statutory: { status: 'calculated' } },
  breakdown: { basic: '1000.00', allowances: '100.00', gross: '1100.00', deductions: '25.00',
    paye: '170.00', employee_pension: '55.00', statutory_deductions: '250.00', net_pay: '850.00' },
};

describe('finalized payslip', () => {
  it('creates a readable one-page PDF from a reconciled finalized snapshot', () => {
    const pdf = generateFinalizedPayslip(period, result, process.env.FIELDOPS_WRITE_DEMO_PDF === '1');
    const text = Buffer.from(pdf).toString('latin1');
    expect(text).toMatch(/^%PDF-1\.4/);
    expect(text).toContain('NET PAY \\(NGN\\): 850.00');
    expect(text).toContain('%%EOF');
    const xref = Number(text.match(/startxref\n(\d+)/)?.[1]);
    expect(text.slice(xref, xref + 4)).toBe('xref');
    if (process.env.FIELDOPS_WRITE_DEMO_PDF === '1') {
      const path = resolve(process.cwd(), '../../docs/demo/sample-payslip.pdf');
      if (existsSync(path)) throw new Error('Demo payslip already exists; refusing to overwrite it.');
      writeFileSync(path, pdf);
    }
  });
  it('blocks drafts, missing values and tampered net pay', () => {
    expect(() => generateFinalizedPayslip({ ...period, status: 'approved' }, result)).toThrow('PAYROLL_NOT_READY');
    expect(() => generateFinalizedPayslip(period, { ...result, breakdown: { ...result.breakdown as object, paye: null } })).toThrow('PAYROLL_NOT_READY');
    expect(() => generateFinalizedPayslip(period, { ...result, breakdown: { ...result.breakdown as object, net_pay: '851.00' } })).toThrow('PAYROLL_NOT_READY');
  });
  it('allows an employee only their own payslip and rejects foreign tenant results', async () => {
    let rows = [result];
    const repo = { getPeriod: async () => period, listResults: async () => rows } as unknown as PayrollRepository;
    const memberships = { findUserMembershipInOrg: async () => ({ id: employee, organization_id: org, status: 'active', role_key: 'employee' }) } as unknown as MembershipRepository;
    const service = new PayslipService(repo, memberships);
    expect((await service.generate('employee-user', org, period.id, employee)).length).toBeGreaterThan(500);
    await expect(service.generate('employee-user', org, period.id, 'another-member')).rejects.toThrow('PAYROLL_FORBIDDEN');
    rows = [{ ...result, organization_id: 'foreign-org' }];
    await expect(service.generate('employee-user', org, period.id, employee)).rejects.toThrow('PAYROLL_FORBIDDEN');
  });
  it('labels finalized TEST company payslips as not for payment', async () => {
    const repo = { getPeriod: async () => period, listResults: async () => [{ ...result, input_snapshot: {
      ...(result.input_snapshot as Record<string, unknown>), employer: { name: 'TEST Payroll 2026 Isolated' },
    } }] } as unknown as PayrollRepository;
    const memberships = { findUserMembershipInOrg: async () => ({ id: employee, organization_id: org, status: 'active', role_key: 'employee' }) } as unknown as MembershipRepository;
    const pdf = await new PayslipService(repo, memberships).generate('employee-user', org, period.id, employee);
    expect(Buffer.from(pdf).toString('latin1')).toContain('TEST - NOT FOR PAYMENT');
  });
});
