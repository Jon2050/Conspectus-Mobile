// Verifies the share-target POST contract and the one-time, expiring receipt handoff.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RECEIPT_IMAGE_MAX_SOURCE_BYTES } from './receiptImageNormalization';
import {
  discardSharedReceipt,
  SHARED_RECEIPT_MAX_AGE_MS,
  storeSharedReceipt,
  takeSharedReceipt,
} from './sharedReceiptHandoff';
import { handleShareTargetRequest, isShareTargetRequest } from './shareTargetRequest';

const SCOPE = 'https://example.test/conspectus/';

const share = async (...files: File[]): Promise<string | null> => {
  const body = new FormData();
  files.forEach((file) => body.append('receipt', file));
  const request = new Request(`${SCOPE}share-target`, { method: 'POST', body });
  const response = await handleShareTargetRequest(request, SCOPE);
  expect(response.status).toBe(303);
  return response.headers.get('location');
};

afterEach(async () => {
  vi.useRealTimers();
  await discardSharedReceipt();
});

describe('share target', () => {
  it('matches only the scoped POST endpoint', () => {
    expect(
      isShareTargetRequest(new Request(`${SCOPE}share-target`, { method: 'POST' }), SCOPE),
    ).toBe(true);
    expect(isShareTargetRequest(new Request(`${SCOPE}share-target`), SCOPE)).toBe(false);
    expect(isShareTargetRequest(new Request(SCOPE, { method: 'POST' }), SCOPE)).toBe(false);
  });

  it('hands the first supported file over exactly once', async () => {
    const location = await share(
      new File(['text'], 'note.txt', { type: 'text/plain' }),
      new File(['%PDF-1.7'], 'bon.pdf', { type: 'application/pdf' }),
      new File(['png'], 'bon.png', { type: 'image/png' }),
    );

    expect(location).toBe(`${SCOPE}#/add?mode=receipt&shared=1`);
    const file = await takeSharedReceipt();
    expect(file).toMatchObject({ name: 'bon.pdf', type: 'application/pdf' });
    expect(await file?.text()).toBe('%PDF-1.7');
    expect(await takeSharedReceipt()).toBeNull();
  });

  it.each([
    ['unsupported_file', new File(['x'], 'a.txt', { type: 'text/plain' })],
    ['empty_file', new File([], 'a.png', { type: 'image/png' })],
    [
      'source_too_large',
      new File([new Uint8Array(RECEIPT_IMAGE_MAX_SOURCE_BYTES + 1)], 'a.png', {
        type: 'image/png',
      }),
    ],
  ])('redirects with %s without retaining the file', async (code, file) => {
    expect(await share(file)).toBe(`${SCOPE}#/add?mode=receipt&shareError=${code}`);
    expect(await takeSharedReceipt()).toBeNull();
  });

  it('deletes discarded and expired files', async () => {
    const file = new File(['png'], 'bon.png', { type: 'image/png' });
    await storeSharedReceipt(file);
    await discardSharedReceipt();
    expect(await takeSharedReceipt()).toBeNull();

    vi.useFakeTimers({ toFake: ['Date'] });
    await storeSharedReceipt(file);
    vi.setSystemTime(Date.now() + SHARED_RECEIPT_MAX_AGE_MS + 1);
    expect(await takeSharedReceipt()).toBeNull();
    vi.useRealTimers();
    expect(await takeSharedReceipt()).toBeNull();
  });
});
