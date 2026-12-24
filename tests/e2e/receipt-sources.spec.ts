// Covers receipt import from PDFs, the clipboard and the Android share target (#288).
import { expect, test, type Page, type Request } from '@playwright/test';

import { APP_BASE_PATH, appPath, installReadyAddTransferTestDb } from './support/app-test-harness';
import { createPdf } from './support/pdf-fixture';
import {
  DERIVATION,
  EXTRACTION,
  installReadyReceiptConfiguration,
  installReceiptAnalysisRoutes,
  READY_RECEIPT_DB,
  RECEIPT_IMAGE,
} from './support/receipt-test-harness';

test.use({ locale: 'de-DE', viewport: { width: 390, height: 844 } });

const prepareReceiptApp = async (page: Page): Promise<Request[]> => {
  await installReadyReceiptConfiguration(page);
  const { completionRequests } = await installReceiptAnalysisRoutes(page, [EXTRACTION, DERIVATION]);
  await installReadyAddTransferTestDb(page, READY_RECEIPT_DB);
  return completionRequests;
};

const selectPdf = (page: Page, buffer: Buffer): Promise<void> =>
  page
    .getByTestId('receipt-image-input')
    .setInputFiles({ name: 'bon.pdf', mimeType: 'application/pdf', buffer });

const readUploadedImage = (page: Page, request: Request) =>
  page.evaluate(async (url) => {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const darkPixels = { left: 0, right: 0 };
    for (let index = 0; index < data.length; index += 4) {
      const column = (index / 4) % canvas.width;
      if (data[index]! < 60) darkPixels[column < canvas.width / 2 ? 'left' : 'right'] += 1;
    }
    return {
      type: url.slice(5, url.indexOf(';')),
      width: canvas.width,
      height: canvas.height,
      ...darkPixels,
    };
  }, request.postDataJSON().messages[1].content[1].image_url.url as string);

const mockClipboard = (page: Page, pngBase64: string | null | 'denied'): Promise<void> =>
  page.addInitScript((content) => {
    const readImage = async (): Promise<Blob> =>
      new Blob([Uint8Array.from(atob(content!), (char) => char.charCodeAt(0))], {
        type: 'image/png',
      });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        read: async () => {
          if (content === 'denied') throw new DOMException('Denied', 'NotAllowedError');
          return content === null ? [] : [{ types: ['image/png'], getType: readImage }];
        },
      },
    });
  }, pngBase64);

test('rasterizes a multi-page PDF locally into one JPEG', async ({ page }) => {
  const violations: string[] = [];
  page.on('console', (message) => {
    if (/Content.Security.Policy/iu.test(message.text())) violations.push(message.text());
  });
  const requests = await prepareReceiptApp(page);
  await page.goto(appPath('#/add'));
  await expect(page.getByTestId('receipt-photo-button')).toBeEnabled();
  await selectPdf(page, createPdf(['Brot 3,50', 'Summe 3,50']));
  await expect(page.getByTestId('receipt-review')).toBeVisible({ timeout: 15_000 });

  const image = await readUploadedImage(page, requests[0]!);
  // Two 226 x 300 pt pages side by side at the maximum 4x scale.
  expect(image).toMatchObject({ type: 'image/jpeg', width: 1808, height: 1200 });
  expect(image.left).toBeGreaterThan(90_000);
  expect(image.right).toBeGreaterThan(90_000);
  expect(violations).toEqual([]);
});

for (const [reason, buffer, message] of [
  ['long', createPdf(['1', '2', '3', '4', '5']), 'mehr als 4 Seiten'],
  ['encrypted', createPdf(['geheim'], { encrypted: true }), 'passwortgeschützt'],
  ['damaged', Buffer.from('%PDF-1.7 broken'), 'konnte nicht gelesen werden'],
] as const) {
  test(`rejects ${reason} PDFs before any provider request`, async ({ page }) => {
    const requests = await prepareReceiptApp(page);
    await page.goto(appPath('#/add'));
    await expect(page.getByTestId('receipt-photo-button')).toBeEnabled();
    await selectPdf(page, buffer);
    await expect(page.getByTestId('add-transfer-form-error')).toContainText(message, {
      timeout: 15_000,
    });
    expect(requests).toHaveLength(0);
  });
}

test('rejects a PDF whose image decoder cannot be loaded', async ({ page }) => {
  const requests = await prepareReceiptApp(page);
  await page.route('**/openjpeg-*.wasm', (route) => route.abort());
  await page.goto(appPath('#/add'));
  await expect(page.getByTestId('receipt-photo-button')).toBeEnabled();
  await selectPdf(page, createPdf(['Brot 3,50'], { jpeg2000Image: true }));
  await expect(page.getByTestId('add-transfer-form-error')).toContainText(
    'PDF-Verarbeitung konnte nicht geladen werden',
    { timeout: 15_000 },
  );
  expect(requests).toHaveLength(0);
});

test('analyzes an image from the clipboard button', async ({ page }) => {
  await mockClipboard(page, RECEIPT_IMAGE.toString('base64'));
  await prepareReceiptApp(page);
  await page.goto(appPath('#/add'));
  await page.getByTestId('receipt-clipboard-button').click();
  await expect(page.getByTestId('receipt-review')).toBeVisible();
  await expect(page.locator('#receipt-source-account')).toHaveValue('');
});

for (const [content, message] of [
  [null, 'Die Zwischenablage ist leer'],
  ['denied', 'nicht erlaubt'],
] as const) {
  test(`explains clipboard failure: ${content ?? 'empty'}`, async ({ page }) => {
    await mockClipboard(page, content);
    await prepareReceiptApp(page);
    await page.goto(appPath('#/add'));
    await page.getByTestId('receipt-clipboard-button').click();
    await expect(page.getByTestId('add-transfer-form-error')).toContainText(message);
    await expect(page.getByTestId('receipt-clipboard-button')).toBeEnabled();
  });
}

test('accepts a pasted PDF but leaves pasted text to the focused field', async ({ page }) => {
  await prepareReceiptApp(page);
  await page.goto(appPath('#/add'));
  await expect(page.getByTestId('receipt-photo-button')).toBeEnabled();
  const paste = (pdf: string | null): Promise<boolean> =>
    page.getByTestId('add-transfer-name').evaluate((element, base64) => {
      const files =
        base64 === null
          ? []
          : [
              new File([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], 'bon.pdf', {
                type: 'application/pdf',
              }),
            ];
      const event = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'clipboardData', { value: { files, getData: () => 'Text' } });
      return element.dispatchEvent(event);
    }, pdf);

  expect(await paste(null)).toBe(true);
  await expect(page.getByTestId('add-transfer-name')).toBeVisible();
  expect(await paste(createPdf(['Brot 3,50']).toString('base64'))).toBe(false);
  await expect(page.getByTestId('receipt-review')).toBeVisible({ timeout: 15_000 });
});

test('asks before a share or reload discards an unconfirmed upload', async ({ page }) => {
  await installReadyAddTransferTestDb(
    page,
    {
      ...READY_RECEIPT_DB,
      fromAccountOptionRows: [
        { accountId: 11, name: 'Girokonto', amountCents: 1000, accountTypeId: 3 },
      ],
    },
    { uploadErrorSequence: [{ code: 'network_error', message: 'Failed to upload' }] },
  );
  const leavingIsGuarded = (): Promise<boolean> =>
    page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));

  await page.goto(appPath('#/add?name=Einkauf&amount=5&fromAccountId=11&toAccountId=2'));
  await expect(page.getByTestId('add-transfer-name')).toHaveValue('Einkauf');
  expect(await leavingIsGuarded()).toBe(false);
  await page.getByTestId('add-transfer-submit').click();
  await expect(page.getByTestId('add-transfer-retry')).toBeVisible();
  expect(await leavingIsGuarded()).toBe(true);
});

const waitForServiceWorker = async (page: Page): Promise<void> => {
  await page.goto(appPath('#/accounts'));
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
    .toBe(true);
};

const shareFile = (page: Page, name: string, type: string, content: Buffer): Promise<void> =>
  page.evaluate(
    ({ action, base64, ...file }) => {
      const form = document.createElement('form');
      form.method = 'POST';
      form.enctype = 'multipart/form-data';
      form.action = action;
      const input = document.createElement('input');
      input.type = 'file';
      input.name = 'receipt';
      const transfer = new DataTransfer();
      const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
      transfer.items.add(new File([bytes], file.name, { type: file.type }));
      input.files = transfer.files;
      form.append(input);
      document.body.append(form);
      form.submit();
    },
    { action: `${APP_BASE_PATH}share-target`, name, type, base64: content.toString('base64') },
  );

test.describe('share target', () => {
  test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'Share targets exist only on Android.',
  );

  test('declares a scoped file share target and shortcuts in the manifest', async ({ page }) => {
    const manifest = await (await page.request.get(appPath('manifest.webmanifest'))).json();

    expect(manifest.share_target).toEqual({
      action: `${APP_BASE_PATH}share-target`,
      method: 'POST',
      enctype: 'multipart/form-data',
      params: {
        files: [
          {
            name: 'receipt',
            accept: ['image/png', 'image/jpeg', 'image/*', 'application/pdf'],
          },
        ],
      },
    });
    expect(manifest.shortcuts).toHaveLength(4);
    for (const shortcut of manifest.shortcuts) {
      expect(shortcut.url.startsWith(APP_BASE_PATH)).toBe(true);
      for (const icon of shortcut.icons) {
        expect((await page.request.get(appPath(icon.src))).ok()).toBe(true);
      }
    }
  });

  for (const [name, type, content] of [
    ['bon.png', 'image/png', RECEIPT_IMAGE],
    ['bon.pdf', 'application/pdf', createPdf(['Brot 3,50'])],
  ] as const) {
    test(`analyzes a shared ${type} once and deletes its handoff`, async ({ page }) => {
      await prepareReceiptApp(page);
      await waitForServiceWorker(page);
      await shareFile(page, name, type, content);
      await expect(page.getByTestId('receipt-review')).toBeVisible({ timeout: 15_000 });
      await expect(page).toHaveURL(/#\/add$/);

      await page.goto(appPath('#/accounts'));
      await page.goto(appPath('#/add?mode=receipt&shared=1'));
      await expect(page.getByTestId('add-transfer-form-error')).toContainText(
        'nicht mehr verfügbar',
      );
    });
  }

  test('keeps a shared file across a sign-in redirect', async ({ page }) => {
    await prepareReceiptApp(page);
    await waitForServiceWorker(page);
    // Returning from Microsoft, the URL holds the response until MSAL restores the start page.
    await page.addInitScript(() => {
      if (!sessionStorage.getItem('returns-from-sign-in')) return;
      window.location.hash = '#code=mock&state=mock';
      const client = (
        window as unknown as { __CONSPECTUS_AUTH_CLIENT__: { initialize(): Promise<void> } }
      ).__CONSPECTUS_AUTH_CLIENT__;
      const initialize = client.initialize.bind(client);
      client.initialize = async () => {
        await initialize();
        window.location.hash = '#/add?mode=receipt&shared=1';
      };
    });
    await page.evaluate(() => sessionStorage.setItem('returns-from-sign-in', '1'));
    await shareFile(page, 'bon.png', 'image/png', RECEIPT_IMAGE);
    await expect(page.getByTestId('receipt-review')).toBeVisible();
  });

  test('drops a late shared file after switching to manual entry', async ({ page }) => {
    const requests = await prepareReceiptApp(page);
    await waitForServiceWorker(page);
    await page.addInitScript(() => {
      const take = IDBObjectStore.prototype.get;
      // Keeps the read transaction open until the test has switched the form.
      IDBObjectStore.prototype.get = function (key) {
        const request = take.call(this, key);
        if (this.name !== 'pending') return request;
        const keepOpen = (): void => {
          if (document.querySelector('[data-testid="add-transfer-name"]') === null) {
            take.call(this, key).onsuccess = keepOpen;
          } else {
            document.documentElement.dataset.handoff = 'read';
          }
        };
        request.addEventListener('success', keepOpen);
        return request;
      };
    });
    await shareFile(page, 'bon.png', 'image/png', RECEIPT_IMAGE);
    await page.getByTestId('receipt-launch-manual').click();
    await expect(page.locator('html')).toHaveAttribute('data-handoff', 'read');
    await page.getByTestId('add-transfer-name').fill('Manuell');
    await expect(page.getByTestId('receipt-progress')).toHaveCount(0);
    expect(requests).toHaveLength(0);
  });

  test('explains an unsupported shared file', async ({ page }) => {
    await prepareReceiptApp(page);
    await waitForServiceWorker(page);
    await shareFile(page, 'notiz.txt', 'text/plain', Buffer.from('Notiz'));
    await expect(page.getByTestId('add-transfer-form-error')).toContainText(
      'Dateiformat wird nicht unterstützt',
    );
    await expect(page.getByTestId('receipt-launch-camera')).toBeEnabled();
  });
});
