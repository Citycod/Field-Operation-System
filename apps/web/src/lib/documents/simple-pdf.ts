/** Small, deterministic, single-page PDF writer for fixed business documents. */
export function simplePdf(lines: string[]): Uint8Array {
  if (!Array.isArray(lines) || lines.length < 1 || lines.length > 48) throw new Error('DOCUMENT_INVALID: PDF line count is out of range.');
  const clean = (value: string) => {
    if (typeof value !== 'string' || value.length > 180) throw new Error('DOCUMENT_INVALID: PDF line is invalid.');
    // Standard PDF Helvetica uses WinAnsi; keep the fixed document explicit and safe.
    return value.normalize('NFKD').replace(/[^\x20-\x7E]/g, '?').replace(/[\\()]/g, '\\$&');
  };
  const content = lines.map((line, index) => `BT /F1 ${index === 0 ? 18 : 11} Tf 50 ${790 - index * 16} Td (${clean(line)}) Tj ET`).join('\n') + '\n';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}endstream`,
  ];
  let pdf = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}
