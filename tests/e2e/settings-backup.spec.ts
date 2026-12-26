// Verifies that settings reach OneDrive and come back on a new installation.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import {
  appPath,
  expandSettingsSections,
  getGraphListChildrenCallCount,
  getSettingsBackup,
  installMockAuthClient,
  installMockCacheStore,
  installMockGraphClient,
  installReadyAddTransferTestDb,
} from './support/app-test-harness';

// The mock database is `file-root-db` on `drive-123`.
const BACKUP = readFileSync('tests/fixtures/settings-backup/v1.json', 'utf-8')
  .replaceAll('drive-1', 'drive-123')
  .replaceAll('db-1', 'file-root-db');
const ACCOUNT_ROWS = [{ accountId: 10, name: 'Girokonto', amountCents: 123456, accountTypeId: 3 }];

const installFreshApp = async (page: Page): Promise<void> => {
  await page.route('https://openrouter.ai/**', (route) => route.abort());
  // Without a database runtime mock, the unbound start and the first opening behave as in production.
  await installMockCacheStore(page);
  await installMockGraphClient(page, {
    settingsBackup: BACKUP,
    downloadBytes: Array.from(readFileSync('tests/fixtures/test.db')),
  });
  await installMockAuthClient(page, { startAuthenticated: true });
  await page.goto(appPath('#/accounts'));
};

test('a new installation restores its settings and opens the database', async ({ page }) => {
  await installFreshApp(page);
  const offer = page.getByTestId('settings-restore-offer');
  await expect(offer).toBeVisible();
  await expect(page.getByTestId('accounts-route-empty')).toBeVisible();

  await page.getByTestId('settings-restore-accept').click();

  await expect(page.getByText('Girokonto')).toBeVisible();
  await expect(offer).toBeHidden();
  expect(await getGraphListChildrenCallCount(page)).toBe(0);

  await page.goto(appPath('#/settings'));
  await expandSettingsSections(page);
  await expect(page.getByTestId('settings-startup-tab')).toHaveValue('transfers');
  await expect(page.getByTestId('settings-summary-income-checkbox')).toBeChecked();
  await expect(page.getByTestId('selected-db-file-summary')).toContainText(
    '/Finanzen/conspectus.db',
  );
  await page.getByTestId('settings-templates-section').locator(':scope > summary').click();
  await expect(page.getByTestId('settings-templates-section')).toContainText('Miete');
});

test('a declined backup can still be restored from Settings', async ({ page }) => {
  await installFreshApp(page);
  await page.getByTestId('settings-restore-decline').click();
  await expect(page.getByTestId('settings-restore-offer')).toBeHidden();

  await page.goto(appPath('#/settings'));
  await expandSettingsSections(page);
  await expect(page.getByTestId('settings-startup-tab')).toHaveValue('accounts');
  await page.getByTestId('settings-backup-restore').click();
  await page.getByTestId('settings-restore-confirm').click();

  // The open view must show the restored values without a reload.
  await expect(page.getByText('Settings restored.')).toBeVisible();
  await expandSettingsSections(page);
  await expect(page.getByTestId('settings-startup-tab')).toHaveValue('transfers');
  await expect(page.getByTestId('selected-db-file-summary')).toContainText('conspectus.db');
});

test('a changed setting is backed up and survives a local reset', async ({ page }) => {
  await installReadyAddTransferTestDb(page, { accountRows: ACCOUNT_ROWS });
  await page.goto(appPath('#/settings'));
  await expandSettingsSections(page);
  await page.getByTestId('settings-startup-tab').selectOption('add');

  const readStartupTab = async (): Promise<unknown> =>
    JSON.parse((await getSettingsBackup(page)) ?? '{}').sections?.startup?.tab;
  await expect.poll(readStartupTab, { timeout: 10_000 }).toBe('add');
  await expect(page.getByTestId('settings-last-backup')).toContainText('UTC');

  await page.getByTestId('reset-local-app-data-button').click();
  await page.getByTestId('confirm-reset-local-app-data-button').click();
  await expect(page.getByTestId('settings-restore-offer')).toBeVisible();
  expect(JSON.parse((await getSettingsBackup(page))!).sections.database.binding.itemId).toBe(
    'file-root-db',
  );
});
