// Covers #284 (monthly summaries & category groups), #285 (Accounts net balance), #286 (last-used account buttons), and #289 (startup tab).
import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import initSqlJs from 'sql.js';

import {
  appPath,
  expandSettingsSections,
  installMockAuthClient,
  installMockGraphClient,
  installMockStartupNetworkState,
  installPersistedBinding,
  installReadyAddTransferTestDb,
} from './support/app-test-harness';

test.use({ locale: 'de-DE', viewport: { width: 390, height: 844 } });

const RECEIPT_IMAGE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

const toUtcEpochDay = (year: number, month: number, day: number): number =>
  Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);

const buildFullConspectusDbBytes = async (): Promise<number[]> => {
  const sql = await initSqlJs({
    locateFile: (file) => path.resolve('node_modules/sql.js/dist', file),
  });
  const db = new sql.Database();
  const oct10 = toUtcEpochDay(2026, 10, 10);
  const oct12 = toUtcEpochDay(2026, 10, 12);
  const oct15 = toUtcEpochDay(2026, 10, 15);
  const sep18 = toUtcEpochDay(2026, 9, 18);

  db.exec(fs.readFileSync('docs/reference/conspectus-live-schema.sql', 'utf8'));
  db.exec(`
    INSERT INTO account_type VALUES (1, 'Primary Income'), (2, 'Primary Spendings'), (3, 'Standard');
    INSERT INTO transfer_type VALUES (1, 'STD_EXPENSE'), (2, 'STD_EARNING'), (3, 'INTERN_TRANSFER');
    INSERT INTO account (account_id, name, amount, ac_order, ac_type_id, visible) VALUES
      (1, 'Income', 0, 0, 1, 0),
      (2, 'Spendings', 0, 0, 2, 0),
      (3, 'Girokonto', 150000, 1, 3, 1),
      (4, 'Kreditkarte', -25000, 2, 3, 1),
      (5, 'Versteckt', 999900, 3, 3, 0);
    INSERT INTO category (category_id, name) VALUES
      (10, 'Lebensmittel'),
      (11, 'Drogerie'),
      (12, 'Miete'),
      (13, 'Freizeit');
    INSERT INTO category_group (category_group_id, group_name) VALUES
      (1, 'Alltag'),
      (2, 'Wohnen'),
      (3, 'Urlaub');
    INSERT INTO category__category_group (category_id, category_group_id) VALUES
      (10, 1),
      (11, 1),
      (12, 2),
      (13, 3);
    INSERT INTO transfer (
      transfer_id, name, from_account, to_account, amount, transfer_type_id,
      category_1_id, category_2_id, category_3_id, date, buyplace
    ) VALUES
      (1, 'Gehalt', 1, 3, 250000, 2, NULL, NULL, NULL, ${oct10}, 'Firma'),
      (2, 'Supermarkt', 3, 2, 4250, 1, 10, 11, NULL, ${oct12}, 'REWE'),
      (3, 'Umbuchung', 3, 4, 10000, 3, 10, 13, NULL, ${oct12}, NULL),
      (4, 'Miete', 3, 2, 80000, 1, 12, NULL, NULL, ${oct15}, 'Vermieter'),
      (5, 'September Einkauf', 3, 2, 1999, 1, 10, NULL, NULL, ${sep18}, 'Lidl');
  `);
  const bytes = Array.from(db.export());
  db.close();
  return bytes;
};

const installRealSqliteApp = async (page: Page): Promise<void> => {
  const bytes = await buildFullConspectusDbBytes();
  await page.clock.setFixedTime(new Date('2026-10-20T12:00:00Z'));
  await installMockAuthClient(page, { startAuthenticated: true });
  await installMockGraphClient(page, {
    metadataETag: '"etag-real-1"',
    downloadBytes: bytes,
  });
  await installPersistedBinding(page);
  await installMockStartupNetworkState(page, true);
};

test('allows choosing the startup tab in Settings while preserving explicit hash routes (#289)', async ({
  page,
  context,
}) => {
  await installReadyAddTransferTestDb(page, {
    accountRows: [{ accountId: 3, name: 'Girokonto', amountCents: 1000, accountTypeId: 3 }],
  });

  await page.goto(appPath('#/settings'));
  await expandSettingsSections(page);
  const startupSelect = page.getByTestId('settings-startup-tab');
  await expect(startupSelect).toHaveValue('accounts');

  await startupSelect.selectOption('transfers');
  await expect(page).toHaveURL(/#\/settings$/);

  await page.goto(appPath());
  await expect(page.getByTestId('route-transfers')).toBeVisible();

  await page.goto(appPath('#/settings'));
  await expect(page.getByTestId('route-settings')).toBeVisible();
  await expandSettingsSections(page);
  await expect(startupSelect).toHaveValue('transfers');
  await startupSelect.selectOption('add');

  const secondPage = await context.newPage();
  await installReadyAddTransferTestDb(secondPage, {
    accountRows: [{ accountId: 3, name: 'Girokonto', amountCents: 1000, accountTypeId: 3 }],
  });
  await page.close();
  await secondPage.goto(appPath());
  await expect(secondPage.getByTestId('route-add')).toHaveCount(1);
  await expect(secondPage.getByRole('dialog')).toBeVisible();
  await expect(secondPage.getByTestId('add-transfer-form')).toBeVisible();

  await secondPage.goto(appPath('#/accounts'));
  await expect(secondPage.getByTestId('route-accounts')).toBeVisible();
});

test('shows Accounts total net balance excluding hidden/primary accounts and updates Transfers summary and category groups (#285, #284)', async ({
  page,
}) => {
  await installRealSqliteApp(page);

  await page.goto(appPath('#/accounts'));
  const totalCard = page.getByTestId('accounts-total-balance');
  await expect(totalCard).toBeVisible();
  await expect(totalCard).toHaveAttribute('data-amount-cents', '125000');
  await expect(totalCard).toHaveAttribute('data-amount-semantic', 'positive');
  await expect(page.getByTestId('accounts-total-balance-amount')).toHaveText('+1.250,00\u00A0€');
  await expect(page.getByTestId('account-card-5')).toHaveCount(0);

  await page.getByRole('link', { name: 'Transfers', exact: true }).click();
  await expect(page.getByTestId('transfers-monthly-summary')).toBeVisible();
  await expect(page.getByTestId('transfers-summary-expenses')).toBeVisible();
  await expect(page.getByTestId('transfers-summary-expenses-amount')).toHaveText('-842,50\u00A0€');
  await expect(page.getByTestId('transfers-summary-income')).toHaveCount(0);
  await expect(page.getByTestId('transfers-summary-balance')).toHaveCount(0);

  await page.getByRole('link', { name: 'Einstellungen', exact: true }).click();
  await expandSettingsSections(page);
  await page.getByTestId('settings-summary-income-checkbox').check();
  await page.getByTestId('settings-summary-balance-checkbox').check();

  await page.getByRole('link', { name: 'Transfers', exact: true }).click();
  await expect(page.getByTestId('transfers-summary-income-amount')).toHaveText('+2.500,00\u00A0€');
  await expect(page.getByTestId('transfers-summary-expenses-amount')).toHaveText('-842,50\u00A0€');
  await expect(page.getByTestId('transfers-summary-balance-amount')).toHaveText('+1.657,50\u00A0€');

  const groupPanel = page.getByTestId('transfers-category-groups');
  await expect(groupPanel).not.toHaveAttribute('open');
  await groupPanel.locator('summary').click();
  await expect(page.getByTestId('transfers-category-group-1')).toContainText('-42,50\u00A0€');
  await expect(page.getByTestId('transfers-category-group-2')).toContainText('-800,00\u00A0€');
  await expect(page.getByTestId('transfers-category-group-3')).toContainText('0,00\u00A0€');

  const summaryBorderColor = await page
    .getByTestId('transfers-monthly-summary')
    .evaluate((element) => getComputedStyle(element).borderTopColor);

  await page.getByTestId('transfers-category-group-1').click();
  await expect(page.getByTestId('transfers-category-group-1')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByTestId('transfers-category-groups-active-badge')).toHaveText(
    'Filter aktiv',
  );
  expect(await groupPanel.evaluate((element) => getComputedStyle(element).borderTopColor)).toBe(
    summaryBorderColor,
  );

  const statusBox = await page.getByTestId('transfers-route-status').boundingBox();
  const sortBox = await page.getByTestId('transfers-sort-button').boundingBox();
  expect(statusBox).not.toBeNull();
  expect(sortBox).not.toBeNull();
  expect(sortBox!.x).toBeGreaterThanOrEqual(statusBox!.x + statusBox!.width);
  expect(
    Math.abs(sortBox!.y + sortBox!.height / 2 - (statusBox!.y + statusBox!.height / 2)),
  ).toBeLessThan(4);
  await expect(page.locator('[data-transfer-id]')).toHaveCount(1);
  await expect(page.getByTestId('transfer-card-2')).toBeVisible();
  await expect(page.getByTestId('transfer-card-3')).toHaveCount(0);
  await expect(page.getByTestId('transfers-summary-expenses-amount')).toHaveText('-842,50\u00A0€');
  await expect(page.getByTestId('transfers-category-group-2')).toContainText('-800,00\u00A0€');

  await page.getByTestId('transfers-category-group-3').click();
  await expect(page.getByTestId('transfers-category-group-1')).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await expect(page.getByTestId('transfers-category-group-3')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByTestId('transfers-group-filter-empty')).toBeVisible();

  await page.getByTestId('transfers-category-group-3').click();
  await expect(page.locator('[data-transfer-id]')).toHaveCount(4);

  await page.getByTestId('transfers-month-previous-button').click();
  await expect(page.getByTestId('transfers-summary-income-amount')).toHaveText('0,00\u00A0€');
  await expect(page.getByTestId('transfers-summary-expenses-amount')).toHaveText('-19,99\u00A0€');
  await expect(page.getByTestId('transfers-summary-balance-amount')).toHaveText('-19,99\u00A0€');
  await expect(page.getByTestId('transfers-category-group-1')).toContainText('-19,99\u00A0€');
  await expect(page.getByTestId('transfers-category-group-2')).toContainText('0,00\u00A0€');

  await page.getByTestId('transfer-card-5').click();
  await expect(page.getByTestId('edit-transfer-form')).toBeVisible();
  await page.getByTestId('add-transfer-amount').fill('29,99€');
  await page.getByTestId('edit-transfer-submit').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('transfers-summary-expenses-amount')).toHaveText('-29,99\u00A0€');
  await page.getByRole('link', { name: 'Konten', exact: true }).click();
  await expect(page.getByTestId('accounts-total-balance-amount')).toHaveText('+1.240,00\u00A0€');

  await page.getByRole('link', { name: 'Einstellungen', exact: true }).click();
  await expandSettingsSections(page);
  await page.getByTestId('settings-summary-income-checkbox').uncheck();
  await page.getByTestId('settings-summary-expenses-checkbox').uncheck();
  await page.getByTestId('settings-summary-balance-checkbox').uncheck();
  await page.getByRole('link', { name: 'Transfers', exact: true }).click();
  await expect(page.getByTestId('transfers-monthly-summary')).toHaveCount(0);
});

test('shows last-used account quick-select buttons for manual and receipt transfers and clears them on reset (#286)', async ({
  page,
}, testInfo) => {
  await page.addInitScript(() => {
    if (window.localStorage.getItem('conspectus.openRouterReceiptSettings')) return;
    window.localStorage.setItem(
      'conspectus.openRouterReceiptSettings',
      JSON.stringify({
        version: 2,
        settingsByAccountId: {
          'mock-home-account': {
            apiKey: 'sk-or-e2e-secret',
            visionModelId: 'provider/shared:free',
            transferModelId: 'provider/shared:free',
            transferRulesOverride: null,
            visionReasoning: {
              modelId: 'provider/shared:free',
              capabilities: { mandatory: false, supportedEfforts: ['high', 'low', 'none'] },
            },
            transferReasoning: {
              modelId: 'provider/shared:free',
              capabilities: { mandatory: false, supportedEfforts: ['high', 'low', 'none'] },
            },
          },
        },
      }),
    );
  });

  await page.route('https://openrouter.ai/api/v1/chat/completions', async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Headers': 'authorization,content-type',
          'Access-Control-Allow-Methods': 'POST,OPTIONS',
        },
      });
      return;
    }
    const body = request.postDataJSON() as { messages?: { content?: unknown }[] };
    const isVision = JSON.stringify(body).includes('image_url');
    const payload = isVision
      ? {
          status: 'ok',
          errorReason: null,
          storeName: 'Markt',
          receiptDate: '2026-10-20',
          receiptTotal: '3,50',
          items: [{ index: 0, name: 'Brot', lineTotal: '3,50' }],
        }
      : {
          status: 'ok',
          errorReason: null,
          buyplace: 'Markt',
          groups: [
            { name: 'Brot', categoryNames: ['Einkauf', 'Lebensmittel'], sourceItemIndexes: [0] },
          ],
        };
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify({
        choices: [
          {
            finish_reason: 'stop',
            message: { role: 'assistant', content: JSON.stringify(payload) },
          },
        ],
      }),
    });
  });

  await installReadyAddTransferTestDb(page, {
    fromAccountOptionRows: [
      { accountId: 1, name: 'Income', amountCents: 0, accountTypeId: 1 },
      { accountId: 11, name: 'Girokonto', amountCents: 100000, accountTypeId: 3 },
    ],
    toAccountOptionRows: [
      { accountId: 2, name: 'Spendings', amountCents: 0, accountTypeId: 2 },
      { accountId: 12, name: 'Kreditkarte', amountCents: 0, accountTypeId: 3 },
    ],
    accountRows: [
      { accountId: 1, name: 'Income', amountCents: 0, accountTypeId: 1 },
      { accountId: 2, name: 'Spendings', amountCents: 0, accountTypeId: 2 },
      { accountId: 11, name: 'Girokonto', amountCents: 100000, accountTypeId: 3 },
      { accountId: 12, name: 'Kreditkarte', amountCents: 0, accountTypeId: 3 },
    ],
    categoryRows: [
      'Einkauf',
      'Lebensmittel',
      'Haushalt, Verbrauchsgüter, Reinigung',
      'Süßigkeiten',
      'Restaurant, Bar, Bäcker',
    ].map((name, index) => ({ categoryId: 20 + index, name })),
  });

  await page.goto(appPath('#/add'));
  await expect(page.getByTestId('add-transfer-from-last-used')).toHaveCount(0);
  await expect(page.getByTestId('add-transfer-to-last-used')).toHaveCount(0);

  await page.getByTestId('add-transfer-name').fill('Umbuchung');
  await page.getByTestId('add-transfer-amount').pressSequentially('1000');
  await page.getByTestId('add-transfer-from-account').selectOption('11');
  await page.getByTestId('add-transfer-to-account').selectOption('12');
  await page.getByTestId('add-transfer-submit').click();
  await expect(page.getByTestId('route-transfers')).toBeVisible();

  await page.getByRole('link', { name: 'Neu', exact: true }).click();
  const fromLastUsed = page.getByTestId('add-transfer-from-last-used');
  const toLastUsed = page.getByTestId('add-transfer-to-last-used');
  await expect(fromLastUsed).toContainText('Girokonto');
  await expect(toLastUsed).toContainText('Kreditkarte');

  const fromSelectBox = await page.getByTestId('add-transfer-from-account').boundingBox();
  const fromButtonBox = await fromLastUsed.boundingBox();
  expect(fromSelectBox).not.toBeNull();
  expect(fromButtonBox).not.toBeNull();
  expect(fromButtonBox!.height).toBeLessThan(fromSelectBox!.height);
  expect(fromButtonBox!.y + fromButtonBox!.height).toBeLessThanOrEqual(fromSelectBox!.y + 1);
  expect(fromButtonBox!.x).toBeGreaterThan(fromSelectBox!.x);

  // Trigger validation error on default Income -> Spendings, then clear via last-used buttons.
  await page.getByTestId('add-transfer-name').fill('Zweiter Transfer');
  await page.getByTestId('add-transfer-amount').pressSequentially('500');
  await page.getByTestId('add-transfer-submit').click();
  await expect(page.getByTestId('add-transfer-from-account')).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  await expect(page.getByTestId('add-transfer-to-account')).toHaveAttribute('aria-invalid', 'true');

  await fromLastUsed.click();
  await expect(page.getByTestId('add-transfer-from-account')).toHaveValue('11');
  await expect(page.getByTestId('add-transfer-from-account')).not.toHaveAttribute(
    'aria-invalid',
    'true',
  );
  await toLastUsed.click();
  await expect(page.getByTestId('add-transfer-to-account')).toHaveValue('12');
  await expect(page.getByRole('dialog')).toBeVisible();

  // Save a receipt batch and verify receipt source quick-select appears without auto-selecting.
  const triggerReceiptUpload = async (): Promise<void> => {
    const chooserPromise = page.waitForEvent('filechooser');
    await page.getByTestId('receipt-photo-button').click();
    if (testInfo.project.name === 'pixel-5') {
      await page.getByTestId('receipt-upload-action').click();
    }
    const fileChooser = await chooserPromise;
    await fileChooser.setFiles({
      name: 'receipt.png',
      mimeType: 'image/png',
      buffer: RECEIPT_IMAGE,
    });
  };

  await triggerReceiptUpload();
  await expect(page.getByTestId('receipt-review')).toBeVisible();
  await expect(page.getByTestId('receipt-source-last-used')).toHaveCount(0);
  await page.locator('#receipt-source-account').selectOption('11');
  await page.getByTestId('receipt-review-save').click();
  await expect(page.getByTestId('route-transfers')).toBeVisible();

  await page.getByRole('link', { name: 'Neu', exact: true }).click();
  await triggerReceiptUpload();
  await expect(page.getByTestId('receipt-review')).toBeVisible();
  await expect(page.locator('#receipt-source-account')).toHaveValue('');
  const receiptLastUsed = page.getByTestId('receipt-source-last-used');
  await expect(receiptLastUsed).toContainText('Girokonto');
  const receiptSelectBox = await page.locator('#receipt-source-account').boundingBox();
  const receiptButtonBox = await receiptLastUsed.boundingBox();
  expect(receiptSelectBox).not.toBeNull();
  expect(receiptButtonBox).not.toBeNull();
  expect(receiptButtonBox!.height).toBeLessThan(receiptSelectBox!.height);
  expect(receiptButtonBox!.y + receiptButtonBox!.height).toBeLessThanOrEqual(
    receiptSelectBox!.y + 1,
  );
  expect(receiptButtonBox!.x).toBeGreaterThan(receiptSelectBox!.x);

  await page.getByTestId('receipt-review-save').click();
  await expect(page.locator('#receipt-source-account')).toHaveAttribute('aria-invalid', 'true');
  await receiptLastUsed.click();
  await expect(page.locator('#receipt-source-account')).toHaveValue('11');
  await expect(page.locator('#receipt-source-account')).not.toHaveAttribute('aria-invalid', 'true');

  // Confirm local reset clears stored last-used accounts.
  await page.getByTestId('add-transfer-close').click();
  await page.getByRole('link', { name: 'Einstellungen', exact: true }).click();
  await expandSettingsSections(page);
  await page.getByTestId('reset-local-app-data-button').click();
  await page.getByTestId('confirm-reset-local-app-data-button').click();
  await expect(page.getByTestId('reset-local-app-data-confirmation')).not.toBeVisible();
  expect(
    await page.evaluate(() => window.localStorage.getItem('conspectus.lastUsedAccounts')),
  ).toBeNull();
});
