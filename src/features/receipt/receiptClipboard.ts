// Reads one receipt image or PDF from the asynchronous clipboard with typed failures.
import { isReceiptMimeType, RECEIPT_PDF_MIME_TYPE } from './receiptFile';

export type ReceiptClipboardErrorCode =
  | 'clipboard_denied'
  | 'clipboard_empty'
  | 'clipboard_unsupported';

export class ReceiptClipboardError extends Error {
  constructor(readonly code: ReceiptClipboardErrorCode) {
    super(`Reading a receipt from the clipboard failed: ${code}.`);
    this.name = 'ReceiptClipboardError';
  }
}

export const receiptClipboardIsAvailable = (): boolean =>
  typeof navigator !== 'undefined' && typeof navigator.clipboard?.read === 'function';

/** Must be called synchronously from a user gesture; Safari rejects any later clipboard access. */
export const readReceiptFromClipboard = async (
  clipboard: Pick<Clipboard, 'read'> = navigator.clipboard,
): Promise<File> => {
  let items: ClipboardItems;
  try {
    items = await clipboard.read();
  } catch {
    throw new ReceiptClipboardError('clipboard_denied');
  }
  if (items.every((item) => item.types.length === 0)) {
    throw new ReceiptClipboardError('clipboard_empty');
  }

  for (const item of items) {
    const type =
      item.types.find((candidate) => candidate === RECEIPT_PDF_MIME_TYPE) ??
      item.types.find(isReceiptMimeType);
    if (type === undefined) continue;
    try {
      return new File([await item.getType(type)], 'clipboard-receipt', { type });
    } catch {
      break;
    }
  }
  throw new ReceiptClipboardError('clipboard_unsupported');
};
