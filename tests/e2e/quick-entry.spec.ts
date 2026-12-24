// Covers manual templates, the New quick-entry menu and #/add shortcut parameters (#287).
import { expect, test, type Page } from '@playwright/test';

import {
  appPath,
  installReadyAddTransferTestDb,
  type MockDbRuntimeOptions,
} from './support/app-test-harness';
import {
  DERIVATION,
  EXTRACTION,
  installReadyReceiptConfiguration,
  installReceiptAnalysisRoutes,
  READY_RECEIPT_DB,
  RECEIPT_IMAGE,
} from './support/receipt-test-harness';

test.use({ locale: 'de-DE', viewport: { width: 390, height: 844 } });

const CONTEXT_KEY = JSON.stringify(['mock-home-account', 'drive-123', 'file-root-db']);
const DATABASE: MockDbRuntimeOptions = {
  ...READY_RECEIPT_DB,
  fromAccountOptionRows: [
    { accountId: 1, name: 'Income', amountCents: 0, accountTypeId: 1 },
    { accountId: 11, name: 'Girokonto', amountCents: 1000, accountTypeId: 3 },
    { accountId: 12, name: 'Kreditkarte', amountCents: 1000, accountTypeId: 3 },
  ],
};
const TEMPLATE = {
  id: 'template-1',
  name: 'Wocheneinkauf',
  buyplace: 'REWE',
  amountCents: 4250,
  fromAccountId: 11,
  toAccountId: 2,
  categoryIds: [20, 21],
};

const seedLocalStorage = (page: Page, key: string, value: unknown): Promise<void> =>
  page.addInitScript(
    ([storageKey, json]) => {
      if (localStorage.getItem(storageKey!) === null) localStorage.setItem(storageKey!, json!);
    },
    [key, JSON.stringify(value)],
  );

const seedTemplates = (page: Page, templates: readonly unknown[]): Promise<void> =>
  seedLocalStorage(page, 'conspectus.manualTransferTemplates', {
    version: 1,
    templatesByContext: { [CONTEXT_KEY]: templates },
  });

const seedLastReceiptAccount = (page: Page, accountId: number): Promise<void> =>
  seedLocalStorage(page, 'conspectus.lastUsedAccounts', {
    version: 1,
    entriesByContext: {
      [CONTEXT_KEY]: {
        manualFromAccountId: null,
        manualToAccountId: null,
        receiptSourceAccountId: accountId,
      },
    },
  });

const openQuickEntryMenu = async (page: Page): Promise<void> => {
  await page.getByTestId('new-entry-menu-button').click();
  await expect(page.getByTestId('new-entry-menu')).toBeVisible();
};

const expectTemplateIsApplied = async (page: Page): Promise<void> => {
  const today = await page.evaluate(() => {
    const now = new Date();
    return [now.getFullYear(), now.getMonth() + 1, now.getDate()]
      .map((part) => String(part).padStart(2, '0'))
      .join('-');
  });
  await expect(page.getByTestId('add-transfer-name')).toHaveValue('Wocheneinkauf');
  await expect(page.getByTestId('add-transfer-date')).toHaveValue(today);
  await expect(page.getByTestId('add-transfer-buyplace')).toHaveValue('REWE');
  await expect(page.getByTestId('add-transfer-amount')).toHaveValue('42,50€');
  await expect(page.getByTestId('add-transfer-from-account')).toHaveValue('11');
  await expect(page.getByTestId('add-transfer-to-account')).toHaveValue('2');
  await expect(page.getByTestId('add-transfer-category-1')).toHaveValue('20');
  await expect(page.getByTestId('add-transfer-category-2')).toHaveValue('21');
};

test('creates, edits, uses and deletes a template from Settings', async ({ page }) => {
  await installReadyAddTransferTestDb(page, DATABASE);
  await page.goto(appPath('#/settings'));
  await page.getByTestId('settings-templates-section').locator('summary').click();
  await expect(page.getByTestId('settings-templates-empty')).toBeVisible();

  await page.getByTestId('settings-template-add').click();
  await page.getByTestId('settings-template-save').click();
  await expect(page.getByTestId('add-transfer-name')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByTestId('add-transfer-name')).toBeFocused();
  await expect(page.getByTestId('add-transfer-amount')).not.toHaveAttribute('aria-invalid', 'true');

  await page.getByTestId('add-transfer-name').fill('Einkauf');
  await expect(page.getByTestId('add-transfer-name')).not.toHaveAttribute('aria-invalid', 'true');
  await page.getByTestId('add-transfer-buyplace').fill('REWE');
  await page.getByTestId('add-transfer-amount').pressSequentially('4250');
  await page.getByTestId('add-transfer-from-account').selectOption('11');
  await page.getByTestId('add-transfer-to-account').selectOption('2');
  await page.getByTestId('add-transfer-category-1').selectOption('20');
  await page.getByTestId('add-transfer-category-2').selectOption('21');
  await page.getByTestId('settings-template-save').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.reload();
  await page.getByTestId('settings-templates-section').locator('summary').click();
  await expect(page.getByTestId('settings-template')).toContainText('REWE · 42,50€');
  await page.getByTestId('settings-template').click();
  await page.getByTestId('add-transfer-name').fill('Wocheneinkauf');
  await page.getByTestId('settings-template-save').click();
  await expect(page.getByTestId('settings-template')).toContainText('Wocheneinkauf');

  await openQuickEntryMenu(page);
  await page.getByRole('menuitem', { name: /Wocheneinkauf/ }).click();
  await expectTemplateIsApplied(page);
  await expect(page).toHaveURL(/#\/add$/);

  await page.goto(appPath('#/settings'));
  await page.getByTestId('settings-templates-section').locator('summary').click();
  await page.getByTestId('settings-template').click();
  await page.getByTestId('settings-template-delete').click();
  await page.getByTestId('settings-template-delete-confirm').click();
  await expect(page.getByTestId('settings-templates-empty')).toBeVisible();
});

test('lists a template whose purchase place equals its account name', async ({ page }) => {
  await seedTemplates(page, [
    { ...TEMPLATE, buyplace: 'Girokonto', amountCents: null, toAccountId: null },
  ]);
  await installReadyAddTransferTestDb(page, DATABASE);
  await page.goto(appPath('#/settings'));
  await page.getByTestId('settings-templates-section').locator('summary').click();
  await expect(
    page.getByTestId('settings-template').getByText('Girokonto', { exact: true }),
  ).toHaveCount(2);
});

test('clears templates together with the other local data on reset', async ({ page }) => {
  await seedTemplates(page, [TEMPLATE]);
  await installReadyAddTransferTestDb(page, DATABASE);
  await page.goto(appPath('#/settings'));
  await page.getByTestId('settings-database-section').locator('summary').click();
  await page.getByTestId('reset-local-app-data-button').click();
  await page.getByTestId('confirm-reset-local-app-data-button').click();
  await expect(page.getByTestId('reset-local-app-data-confirmation')).toBeHidden();
  expect(
    await page.evaluate(() => localStorage.getItem('conspectus.manualTransferTemplates')),
  ).toBeNull();
});

test('opens the quick-entry menu by long press without navigating on release', async ({ page }) => {
  await installReadyAddTransferTestDb(page, DATABASE);
  await page.goto(appPath('#/accounts'));
  const newLink = page.getByRole('link', { name: 'Neu', exact: true });
  const bounds = (await newLink.boundingBox())!;
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await expect(page.getByTestId('new-entry-menu')).toBeVisible();
  await page.mouse.up();
  await expect(page.getByTestId('new-entry-menu')).toBeVisible();
  await expect(page).toHaveURL(/#\/accounts$/);

  await page.mouse.click(10, 10);
  await expect(page.getByTestId('new-entry-menu')).toBeHidden();
  await newLink.click();
  await expect(page).toHaveURL(/#\/add$/);
});

test('supports context-menu opening and full keyboard control', async ({ page }) => {
  await seedTemplates(page, [TEMPLATE]);
  await installReadyAddTransferTestDb(page, DATABASE);
  await page.goto(appPath('#/accounts'));
  await page.getByRole('link', { name: 'Neu', exact: true }).click({ button: 'right' });
  const items = page.getByRole('menuitem');
  await expect(items).toHaveText([
    'Neuer Transfer',
    'Transfer diktieren',
    'Bon scannen',
    /Wocheneinkauf\s*REWE · 42,50€/,
  ]);
  await page.keyboard.press('ArrowUp');
  await expect(items.nth(3)).toBeFocused();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowDown');
  await expect(items.nth(1)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('new-entry-menu')).toBeHidden();

  await page.getByTestId('new-entry-menu-button').press('Enter');
  await expect(items.nth(0)).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expectTemplateIsApplied(page);
});

test('keeps an unsaved draft when New Transfer is chosen from the menu', async ({ page }) => {
  await installReadyAddTransferTestDb(page, DATABASE);
  await page.goto(appPath('#/add'));
  await page.getByTestId('add-transfer-name').fill('Entwurf');
  await page.getByTestId('add-transfer-close').click();
  await openQuickEntryMenu(page);
  await page.getByTestId('new-entry-transfer').click();
  await expect(page.getByTestId('add-transfer-name')).toHaveValue('Entwurf');
});

test('opens the camera inside the menu tap and preselects the last receipt account', async ({
  page,
}) => {
  await seedLastReceiptAccount(page, 12);
  await installReadyReceiptConfiguration(page);
  await installReceiptAnalysisRoutes(page, [EXTRACTION, DERIVATION]);
  await installReadyAddTransferTestDb(page, DATABASE);
  await page.goto(appPath('#/accounts'));
  await expect(page.getByTestId('route-accounts')).toBeVisible();
  await openQuickEntryMenu(page);
  const chooserPromise = page.waitForEvent('filechooser');
  await page.getByTestId('new-entry-receipt').click();
  const chooser = await chooserPromise;
  await expect(page.getByTestId('receipt-launch')).toBeVisible();
  await expect(page.getByTestId('receipt-launch-account')).toContainText('Kreditkarte');
  await chooser.setFiles({ name: 'bon.png', mimeType: 'image/png', buffer: RECEIPT_IMAGE });

  await expect(page.getByTestId('receipt-review')).toBeVisible();
  await expect(page.locator('#receipt-source-account')).toHaveValue('12');
});

test('offers a focused camera button after a cold receipt shortcut start', async ({ page }) => {
  await seedLastReceiptAccount(page, 99);
  await installReadyReceiptConfiguration(page);
  await installReceiptAnalysisRoutes(page, [EXTRACTION, DERIVATION]);
  await installReadyAddTransferTestDb(page, DATABASE);
  await page.goto(appPath('#/add?mode=receipt&preselectLast=1'));
  const cameraButton = page.getByTestId('receipt-launch-camera');
  await expect(cameraButton).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Bon scannen' })).toBeVisible();
  await expect(page.getByTestId('receipt-launch-account')).toHaveCount(0);
  await expect(page.getByTestId('receipt-camera-input')).toHaveAttribute('accept', 'image/*');
  await expect(page.getByTestId('receipt-camera-input')).toHaveAttribute('capture', 'environment');

  const chooserPromise = page.waitForEvent('filechooser');
  await cameraButton.click();
  await (
    await chooserPromise
  ).setFiles({
    name: 'bon.png',
    mimeType: 'image/png',
    buffer: RECEIPT_IMAGE,
  });
  await expect(page.getByTestId('receipt-review')).toBeVisible();
  await expect(page.locator('#receipt-source-account')).toHaveValue('');
});

test('explains a missing receipt setup and allows switching to manual entry', async ({ page }) => {
  await installReadyAddTransferTestDb(page, DATABASE);
  await page.goto(appPath('#/accounts'));
  await expect(page.getByTestId('route-accounts')).toBeVisible();
  await openQuickEntryMenu(page);
  await page.getByTestId('new-entry-receipt').click();
  await expect(page.getByTestId('add-transfer-form-error')).toContainText(
    'Beleg-KI ist nicht vollständig eingerichtet',
  );
  let fileChooserOpened = false;
  page.on('filechooser', () => (fileChooserOpened = true));
  await page.getByTestId('receipt-launch-camera').click();
  await page.getByTestId('receipt-launch-manual').click();
  await expect(page.getByTestId('add-transfer-name')).toBeVisible();
  await expect(page.getByTestId('add-transfer-form-error')).toHaveCount(0);
  expect(fileChooserOpened).toBe(false);
});

test('applies template slots and explicit parameters without trusting stale values', async ({
  page,
}) => {
  await seedTemplates(page, [TEMPLATE, { ...TEMPLATE, id: 'template-2', fromAccountId: 99 }]);
  await installReadyAddTransferTestDb(page, DATABASE);
  await page.goto(appPath('#/add?templateIndex=0'));
  await expectTemplateIsApplied(page);
  await expect(page.getByTestId('add-request-notice')).toHaveCount(0);

  await page.evaluate(() => {
    window.location.hash = '#/add?template=template-2&amount=9,99&category1Id=999';
  });
  await expect(page.getByTestId('add-request-notice')).toContainText('nicht mehr verfügbar');
  await expect(page.getByTestId('add-transfer-amount')).toHaveValue('9,99€');
  await expect(page.getByTestId('add-transfer-from-account')).toHaveValue('1');
  await expect(page.getByTestId('add-transfer-category-1')).toHaveValue('-1');

  await page.evaluate(() => {
    window.location.hash = '#/add?template=deleted';
  });
  await expect(page.getByTestId('add-request-notice')).toContainText('Diese Vorlage gibt es nicht');
  await expect(page.getByTestId('add-transfer-amount')).toHaveValue('9,99€');
});

test('keeps the shortcut request in the URL for session recovery', async ({ page }) => {
  await installReadyAddTransferTestDb(page, DATABASE, {
    metadataErrorSequence: [{ code: 'unauthorized', message: 'Expired.', status: 401 }],
  });
  await page.goto(appPath('#/add?templateIndex=0'));
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as Window & { __CONSPECTUS_SESSION_RESUME_START_PAGES__?: string[] })
            .__CONSPECTUS_SESSION_RESUME_START_PAGES__?.[0],
      ),
    )
    .toContain('#/add?templateIndex=0');
});
