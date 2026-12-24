// Defines which files the receipt workflow accepts from pickers, shares and the clipboard.
export const RECEIPT_PDF_MIME_TYPE = 'application/pdf';
export const RECEIPT_FILE_ACCEPT = `image/*,${RECEIPT_PDF_MIME_TYPE}`;

const PDF_SIGNATURE = '%PDF-';
// PDF readers tolerate leading bytes as long as the signature starts within the first KiB.
const PDF_SIGNATURE_SEARCH_BYTES = 1024;

export const isReceiptMimeType = (type: string): boolean =>
  type.startsWith('image/') || type === RECEIPT_PDF_MIME_TYPE;

export const findReceiptFile = (files: Iterable<File>): File | null =>
  [...files].find((file) => isReceiptMimeType(file.type)) ?? null;

export const isPdfFile = async (file: Blob): Promise<boolean> => {
  if (file.type === RECEIPT_PDF_MIME_TYPE) return true;
  const head = new Uint8Array(await file.slice(0, PDF_SIGNATURE_SEARCH_BYTES).arrayBuffer());
  return String.fromCharCode(...head).includes(PDF_SIGNATURE);
};
