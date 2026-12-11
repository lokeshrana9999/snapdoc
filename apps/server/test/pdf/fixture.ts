/** Build a small, offset-correct PDF (classic xref table) from object bodies, numbered from 1. */
export function fixturePdf(objects: string[], trailer: string): Buffer {
  let pdf = '%PDF-1.7\n';
  const offsets = objects.map((object, i) => {
    const offset = pdf.length;
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  return Buffer.from(`${pdf}trailer\n<< /Size ${offsets.length + 1} ${trailer} >>\nstartxref\n${xref}\n%%EOF\n`, 'latin1');
}
