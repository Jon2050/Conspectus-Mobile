// Builds minimal valid PDFs in memory so receipt tests need no binary fixtures.
// Only a 64 x 64 size marker: enough for a reader to request its JPEG 2000 decoder.
const JPEG_2000_HEADER = `ff5100000000${'00000040'.repeat(2)}${'00'.repeat(24)}0001>`;

export const createPdf = (
  pageTexts: readonly string[],
  options: { readonly encrypted?: boolean; readonly jpeg2000Image?: boolean } = {},
): Buffer => {
  const pageIds = pageTexts.map((_text, index) => 4 + index * 2);
  const imageId = 4 + pageTexts.length * 2;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...pageTexts.flatMap((text, index) => {
      // A solid block next to the text proves that page content reached the raster.
      const image = options.jpeg2000Image ? ' q 64 0 0 64 150 20 cm /Im1 Do Q' : '';
      const content = `0 0 0 rg 20 20 100 60 re f BT /F1 18 Tf 20 250 Td (${text}) Tj ET${image}`;
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 226 300] /Contents ${pageIds[index]! + 1} 0 R /Resources << /Font << /F1 3 0 R >>${options.jpeg2000Image ? ` /XObject << /Im1 ${imageId} 0 R >>` : ''} >> >>`,
        `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
      ];
    }),
    ...(options.jpeg2000Image
      ? [
          `<< /Type /XObject /Subtype /Image /Width 64 /Height 64 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter [/ASCIIHexDecode /JPXDecode] /Length ${JPEG_2000_HEADER.length} >>\nstream\n${JPEG_2000_HEADER}\nendstream`,
        ]
      : []),
    // Arbitrary password hashes: every reader must ask for a password it can never derive.
    ...(options.encrypted
      ? [`<< /Filter /Standard /V 1 /R 2 /P -4 /O <${'11'.repeat(32)}> /U <${'22'.repeat(32)}> >>`]
      : []),
  ];

  let body = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const encryption = options.encrypted
    ? ` /Encrypt ${objects.length} 0 R /ID [<${'33'.repeat(16)}> <${'33'.repeat(16)}>]`
    : '';
  const table = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  return Buffer.from(
    `${body}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${table}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${encryption} >>\nstartxref\n${body.length}\n%%EOF\n`,
    'latin1',
  );
};
