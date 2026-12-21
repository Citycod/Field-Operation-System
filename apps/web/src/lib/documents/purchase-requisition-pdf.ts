import type { FormSchemaV1 } from '@field/form-engine';
import { simplePdf } from './simple-pdf';

type Row = { values: Record<string, unknown> };
export function requisitionItemRows(schema: FormSchemaV1, details: Record<string, Row[]>): Row[] {
  const tab = schema.tabs.find(item => item.type === 'details' && item.key === 'items');
  return tab ? details[tab.id] ?? [] : [];
}
const clean = (value: unknown) => String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
const fit = (value: unknown, length: number) => clean(value).slice(0, length).padEnd(length);

/** Exports the same header, information, items and totals groups as the record view. */
export function renderPurchaseRequisitionPdf(input: { schema: FormSchemaV1; companyName: string; number: string | null;
  status: string; createdAt: string; fields: Record<string, unknown>; rows: Row[] }): Uint8Array {
  const { schema, fields, rows } = input;
  if (!schema.form.key.startsWith('purchase_requisition_')) throw new Error('DOCUMENT_INVALID: This is not a purchase requisition.');
  if (!rows.length || rows.length > 20) throw new Error('DOCUMENT_INVALID: PDF supports 1 to 20 items.');
  for (const key of ['sub_total', 'tax_total', 'grand_total'])
    if (typeof fields[key] !== 'string' || !/^-?\d+(?:\.\d+)?$/.test(fields[key]))
      throw new Error(`DOCUMENT_INVALID: Stored ${key} is missing.`);
  const lines = [
    `${clean(input.companyName)} | PURCHASE REQUISITION`,
    ...(input.status !== 'approved' ? ['DRAFT - NOT FOR PAYMENT'] : []),
    `No: ${clean(input.number) || 'Pending'}     Date: ${input.createdAt.slice(0, 10)}     Status: ${clean(input.status).toUpperCase()}`,
    `Priority: ${clean(fields.priority)}     Currency: ${clean(fields.currency)}`,
    '', 'REQUESTOR INFORMATION',
    `Requestor: ${clean(fields.requestor_name)}     Department: ${clean(fields.department)}     Employee ID: ${clean(fields.employee_id)}`,
    `Email: ${clean(fields.email)}     Phone: ${clean(fields.phone)}`,
    '', 'DELIVERY INFORMATION',
    `Deliver to: ${clean(fields.deliver_to)}     Requested: ${clean(fields.requested_date)}`,
    `Address: ${clean(fields.delivery_address)}`,
    '', 'PURCHASE INFORMATION',
    `Buyer: ${clean(fields.buyer)}     Payment terms: ${clean(fields.payment_terms)}`,
    `Cost center: ${clean(fields.cost_center)}     Project: ${clean(fields.project_code)}`,
    '', 'ITEMS',
    'No  Description                   Qty       Unit price      Tax %       Amount',
    ...rows.map((row, index) => `${fit(index + 1, 4)}${fit(row.values.description, 30)}${fit(row.values.quantity, 10)}${fit(row.values.unit_price, 16)}${fit(row.values.tax_percent, 12)}${fit(row.values.amount, 12)}`),
    '', `Sub total: ${fields.sub_total}     Tax total: ${fields.tax_total}     Grand total: ${fields.grand_total} ${clean(fields.currency)}`,
    '', `Justification: ${clean(fields.business_justification)}`,
  ];
  return simplePdf(lines.map(line => line.slice(0, 180)));
}
