// Turns an Android share POST into a buffered receipt and a redirect to the receipt workflow.
import { SHARE_TARGET_FILE_FIELD, SHARE_TARGET_PATH } from '../pwaEntryPoints';
import { findReceiptFile } from './receiptFile';
import { RECEIPT_IMAGE_MAX_SOURCE_BYTES } from './receiptImageNormalization';
import { storeSharedReceipt } from './sharedReceiptHandoff';

const storeFirstReceipt = async (request: Request): Promise<string> => {
  try {
    const entries = (await request.formData()).getAll(SHARE_TARGET_FILE_FIELD);
    const file = findReceiptFile(entries.filter((entry) => entry instanceof File));
    if (file === null) return 'shareError=unsupported_file';
    if (file.size === 0) return 'shareError=empty_file';
    if (file.size > RECEIPT_IMAGE_MAX_SOURCE_BYTES) return 'shareError=source_too_large';
    await storeSharedReceipt(file);
    return 'shared=1';
  } catch {
    return 'shareError=shared_unavailable';
  }
};

export const isShareTargetRequest = (request: Request, scope: string): boolean =>
  request.method === 'POST' &&
  new URL(request.url).pathname === new URL(SHARE_TARGET_PATH, scope).pathname;

export const handleShareTargetRequest = async (
  request: Request,
  scope: string,
): Promise<Response> => {
  const result = await storeFirstReceipt(request);
  return Response.redirect(new URL(`#/add?mode=receipt&${result}`, scope).toString(), 303);
};
