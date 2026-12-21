import type { FormSchemaV1 } from '@field/form-engine';
import { PDFDocument, StandardFonts, rgb, type PDFPage, type PDFFont } from 'pdf-lib';

type Row = { values: Record<string, unknown> };
const navy = rgb(.07, .2, .43), pale = rgb(.93, .96, 1), line = rgb(.81, .86, .92);
const ink = rgb(.25, .32, .43), white = rgb(1, 1, 1);
const width = 595, margin = 32;
const safe = (value: unknown) => String(value ?? '').normalize('NFKD').replace(/[^\x20-\x7e]/g, '?').replace(/\s+/g, ' ').trim();

export function requisitionItemRows(schema: FormSchemaV1, details: Record<string, Row[]>): Row[] {
  const tab = schema.tabs.find(item => item.type === 'details' && item.key === 'items');
  return tab ? details[tab.id] ?? [] : [];
}

function write(page: PDFPage, font: PDFFont, value: unknown, x: number, y: number, size = 8,
  color = ink, maxWidth = 500) {
  const source = safe(value);
  let fitted = source;
  while (fitted.length && font.widthOfTextAtSize(fitted, size) > maxWidth) fitted = fitted.slice(0, -1);
  if (fitted.length < source.length) fitted = fitted.slice(0, Math.max(0, fitted.length - 3)) + '...';
  page.drawText(fitted, { x, y, size, font, color });
}

/** Screen-matched, paginated blue document layout. */
export async function renderPurchaseRequisitionPdf(input: { schema: FormSchemaV1; companyName: string; number: string | null;
  status: string; createdAt: string; fields: Record<string, unknown>; rows: Row[];
  notes?: Array<{ text?: string }>; attachments?: Array<{ name?: string; size?: number }>;
  logoBytes?: Uint8Array; logoType?: 'image/png' | 'image/jpeg' }): Promise<Uint8Array> {
  const { schema, fields, rows } = input;
  if (!schema.form.key.startsWith('purchase_requisition_')) throw new Error('DOCUMENT_INVALID: This is not a purchase requisition.');
  if (!rows.length || rows.length > 500) throw new Error('DOCUMENT_INVALID: PDF supports 1 to 500 items.');
  for (const key of ['sub_total', 'tax_total', 'grand_total'])
    if (typeof fields[key] !== 'string' || !/^-?\d+(?:\.\d+)?$/.test(fields[key]))
      throw new Error(`DOCUMENT_INVALID: Stored ${key} is missing.`);
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const logo = input.logoBytes && input.logoType ? await (input.logoType === 'image/png'
    ? pdf.embedPng(input.logoBytes) : pdf.embedJpg(input.logoBytes)).catch(() => null) : null;
  let page = pdf.addPage([width, 842]), y = 807;
  const newPage = () => { page = pdf.addPage([width, 842]); y = 807;
    write(page, bold, `${input.companyName} | Purchase Requisition ${input.number ?? ''}`, margin, y, 9, navy); y -= 25; };
  const space = (height: number) => { if (y - height < 44) newPage(); };
  const heading = (title: string) => { space(34);
    page.drawRectangle({ x: margin, y: y - 17, width: width - margin * 2, height: 22, color: pale, borderColor: line, borderWidth: .6 });
    write(page, bold, title.toUpperCase(), margin + 9, y - 10, 8, navy); y -= 32; };
  page.drawRectangle({ x: margin, y: 731, width: width - margin * 2, height: 78, borderColor: line, borderWidth: .8 });
  if (logo) page.drawImage(logo, { x: margin + 10, y: 753, width: 36, height: 36 });
  else { page.drawRectangle({ x: margin + 10, y: 753, width: 36, height: 36, color: navy });
    write(page, bold, safe(input.companyName).slice(0, 1).toUpperCase(), margin + 24, 765, 14, white); }
  write(page, bold, input.companyName, margin + 55, 773, 10, navy, 112);
  write(page, bold, 'PURCHASE REQUISITION', 212, 773, 11, navy, 205);
  page.drawRectangle({ x: 432, y: 738, width: 123, height: 64, borderColor: line, borderWidth: .6 });
  [`No: ${input.number ?? 'Pending'}`, `Date: ${input.createdAt.slice(0, 10)}`,
    `Status: ${input.status}`, `Priority: ${safe(fields.priority) || 'Normal'}`]
    .forEach((value, index) => write(page, regular, value, 438, 789 - index * 14, 7, ink, 111));
  y = 716;
  if (input.status !== 'approved') { write(page, bold, 'DRAFT - NOT FOR PAYMENT', margin, y, 10, rgb(.7, .13, .2)); y -= 21; }
  const cards: Array<[string, Array<[string, unknown]>]> = [
    ['Requestor information', [['Name', fields.requestor_name], ['Department', fields.department],
      ['Employee ID', fields.employee_id], ['Phone', fields.phone], ['Email', fields.email]]],
    ['Delivery information', [['Deliver to', fields.deliver_to], ['Address', fields.delivery_address],
      ['Requested date', fields.requested_date], ['Shipping', fields.shipping_method], ['Incoterms', fields.incoterms]]],
    ['Purchase information', [['Buyer', fields.buyer], ['Currency', fields.currency],
      ['Payment terms', fields.payment_terms], ['Cost center', fields.cost_center], ['Project', fields.project_code]]],
  ];
  const cardWidth = (width - margin * 2 - 14) / 3;
  cards.forEach(([title, values], index) => {
    const x = margin + index * (cardWidth + 7);
    page.drawRectangle({ x, y: y - 126, width: cardWidth, height: 126, borderColor: line, borderWidth: .7 });
    page.drawRectangle({ x, y: y - 24, width: cardWidth, height: 24, color: pale });
    write(page, bold, title.toUpperCase(), x + 6, y - 16, 7, navy, cardWidth - 12);
    values.forEach(([key, value], item) => {
      write(page, regular, key, x + 6, y - 40 - item * 17, 6.5, ink, 51);
      write(page, regular, value || '-', x + 59, y - 40 - item * 17, 7, navy, cardWidth - 65);
    });
  });
  y -= 141;
  heading('Details / Items');
  const columns = [margin + 5, margin + 28, margin + 190, margin + 243, margin + 306, margin + 374, margin + 450];
  const tableHeader = () => { space(24);
    page.drawRectangle({ x: margin, y: y - 18, width: width - margin * 2, height: 20, color: pale });
    ['#', 'Description', 'Qty', 'Unit price', 'Tax %', 'Amount', 'Need by'].forEach((name, index) =>
      write(page, bold, name, columns[index], y - 11, 7, navy, (columns[index + 1] ?? width - margin) - columns[index] - 4));
    y -= 22; };
  tableHeader();
  rows.forEach((row, index) => {
    if (y < 66) { newPage(); tableHeader(); }
    if (index % 2) page.drawRectangle({ x: margin, y: y - 15, width: width - margin * 2, height: 17, color: rgb(.975, .985, 1) });
    [index + 1, row.values.description, row.values.quantity, row.values.unit_price, row.values.tax_percent,
      row.values.amount, row.values.need_by_date].forEach((value, position) =>
      write(page, regular, value, columns[position], y - 10, 7, ink,
        (columns[position + 1] ?? width - margin) - columns[position] - 4));
    y -= 17;
  });
  space(82); y -= 8;
  page.drawRectangle({ x: 329, y: y - 67, width: 234, height: 67, borderColor: line, borderWidth: .7 });
  [['Sub total', fields.sub_total], ['Tax total', fields.tax_total], ['Grand total', fields.grand_total]].forEach(([key, value], index) => {
    write(page, index === 2 ? bold : regular, key, 338, y - 15 - index * 20, 8, index === 2 ? navy : ink);
    write(page, index === 2 ? bold : regular, `${fields.currency ?? 'NGN'} ${value}`, 464, y - 15 - index * 20, 8,
      index === 2 ? navy : ink, 90);
  });
  y -= 83;
  heading('Notes');
  const notes = [...(input.notes ?? []).map(note => note.text), fields.business_justification].filter(Boolean);
  if (!notes.length) { write(page, regular, 'No notes.', margin + 6, y); y -= 18; }
  for (const note of notes) { space(18); write(page, regular, note, margin + 6, y, 8, ink, width - margin * 2 - 12); y -= 18; }
  heading('Attachments');
  if (!input.attachments?.length) { write(page, regular, 'No attachments.', margin + 6, y); y -= 18; }
  for (const attachment of input.attachments ?? []) { space(18);
    write(page, regular, `${attachment.name ?? 'Attachment'} (${Math.ceil((attachment.size ?? 0) / 1024)} KB)`, margin + 6, y);
    y -= 18; }
  return pdf.save();
}
