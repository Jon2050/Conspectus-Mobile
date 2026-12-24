// Verifies receipt file detection and clipboard type selection with user-facing error codes.
import { describe, expect, it } from 'vitest';

import { readReceiptFromClipboard } from './receiptClipboard';
import { findReceiptFile, isPdfFile } from './receiptFile';

const clipboardWith = (...items: Record<string, string>[]): Pick<Clipboard, 'read'> => ({
  read: async () =>
    items.map(
      (item) =>
        ({
          types: Object.keys(item),
          getType: async (type: string) => new Blob([item[type]!], { type }),
        }) as unknown as ClipboardItem,
    ),
});

describe('readReceiptFromClipboard', () => {
  it.each(['image/png', 'image/jpeg', 'application/pdf'])('returns %s content', async (type) => {
    const file = await readReceiptFromClipboard(
      clipboardWith({ 'text/html': '<img>' }, { 'text/plain': 'x', [type]: 'receipt' }),
    );

    expect(file.type).toBe(type);
    expect(await file.text()).toBe('receipt');
  });

  it('distinguishes empty and unsupported clipboards', async () => {
    await expect(readReceiptFromClipboard(clipboardWith())).rejects.toMatchObject({
      code: 'clipboard_empty',
    });
    await expect(
      readReceiptFromClipboard(clipboardWith({ 'text/plain': 'x' })),
    ).rejects.toMatchObject({ code: 'clipboard_unsupported' });
  });

  it('reports a denied or dismissed permission prompt', async () => {
    const denied = { read: () => Promise.reject(new DOMException('No', 'NotAllowedError')) };

    await expect(readReceiptFromClipboard(denied)).rejects.toMatchObject({
      code: 'clipboard_denied',
    });
  });
});

describe('receipt file detection', () => {
  it('picks the first supported file', () => {
    const image = new File(['x'], 'a.jpg', { type: 'image/jpeg' });

    expect(findReceiptFile([new File(['x'], 'a.txt', { type: 'text/plain' }), image])).toBe(image);
    expect(findReceiptFile([])).toBeNull();
  });

  it('recognizes PDFs by type or by a signature within the tolerated leading bytes', async () => {
    expect(await isPdfFile(new File(['x'], 'a', { type: 'application/pdf' }))).toBe(true);
    expect(await isPdfFile(new File(['\n\n%PDF-1.7'], 'a'))).toBe(true);
    expect(await isPdfFile(new File([`${' '.repeat(1024)}%PDF-1.7`], 'a'))).toBe(false);
    expect(await isPdfFile(new File(['PNG'], 'a.png', { type: 'image/png' }))).toBe(false);
  });
});
