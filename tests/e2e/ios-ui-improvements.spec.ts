import { expect, test } from '@playwright/test';
import { appPath, installReadyAddTransferTestDb } from './support/app-test-harness';

const accounts = [
  { accountId: 1, name: 'Income with custom name', amountCents: 0, accountTypeId: 1 },
  { accountId: 2, name: 'Spendings with custom name', amountCents: 0, accountTypeId: 2 },
  { accountId: 3, name: 'Checking account', amountCents: 10000, accountTypeId: 3 },
];

test('starts every settings section collapsed and keeps each section independently toggleable', async ({
  page,
}, testInfo) => {
  await installReadyAddTransferTestDb(page);
  await page.goto(appPath('#/settings'));
  const sections = page.locator('.settings-section');
  await expect(sections).toHaveCount(8);
  for (const section of await sections.all()) {
    await expect(section).not.toHaveAttribute('open');
  }
  await expect(page.getByTestId('settings-safety-recovery')).not.toBeVisible();
  await expect(page.getByTestId('openrouter-settings')).not.toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('settings-collapsed.png') });
  const database = page.getByTestId('settings-database-section');
  await database.locator('summary').click();
  await expect(page.getByTestId('binding-status-message')).toBeVisible();
  const receipt = page.getByTestId('settings-receipt-section');
  await receipt.locator('summary').click();
  await expect(page.getByTestId('openrouter-settings')).toBeVisible();
  await database.locator('summary').click();
  await expect(page.getByTestId('binding-status-message')).not.toBeVisible();
  await expect(receipt).toHaveAttribute('open', '');
  await page.getByTestId('settings-safety-section').locator('summary').click();
  await expect(page.getByTestId('settings-safety-recovery')).toBeVisible();
  await page.reload();
  await expect(sections).toHaveCount(8);
  await expect(page.locator('.settings-section[open]')).toHaveCount(0);
});

test('defaults manual accounts by type, preserves the draft and restores defaults after saving', async ({
  page,
}, testInfo) => {
  await installReadyAddTransferTestDb(page, {
    accountRows: accounts,
    fromAccountOptionRows: [accounts[0], accounts[2]],
    toAccountOptionRows: [accounts[1], accounts[2]],
  });
  await page.goto(appPath('#/add'));
  const from = page.getByTestId('add-transfer-from-account');
  const to = page.getByTestId('add-transfer-to-account');
  await expect(from).toHaveValue('1');
  await expect(to).toHaveValue('2');
  await expect(page.getByTestId('bottom-sheet-close')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('manual-transfer.png') });
  await from.selectOption('3');
  await page.getByTestId('add-transfer-name').fill('Draft purchase');
  await page.getByTestId('add-transfer-amount').pressSequentially('1250');
  await page.getByTestId('add-transfer-close').click();
  await page.getByRole('link', { name: 'Add', exact: true }).click();
  await expect(from).toHaveValue('3');
  await expect(to).toHaveValue('2');
  await page.getByTestId('add-transfer-submit').click();
  await expect(page.getByTestId('route-transfers')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('link', { name: 'Add', exact: true }).click();
  await expect(page.getByTestId('add-transfer-name')).toHaveValue('');
  await expect(from).toHaveValue('1');
  await expect(to).toHaveValue('2');
});

test('keeps transfer rows evenly spaced and categories right-aligned when content wraps', async ({
  page,
}, testInfo) => {
  await page.clock.setFixedTime(new Date('2026-10-21T12:00:00Z'));
  await installReadyAddTransferTestDb(page, {
    forceAlwaysOpen: true,
    accountRows: accounts,
    categoryRows: [
      { categoryId: 1, name: 'Food' },
      { categoryId: 2, name: 'Household supplies' },
      { categoryId: 3, name: 'Everyday household and cleaning essentials' },
    ],
    transferRows: [
      {
        transferId: 1,
        bookingDateEpochDay: 20747,
        name: 'Short categories',
        amountCents: 500,
        fromAccountId: 3,
        toAccountId: 2,
        categoryIds: [1],
        buyplace: null,
      },
      {
        transferId: 2,
        bookingDateEpochDay: 20747,
        name: 'Pfand, Brötchen, Aufstrich, Milch, Skyr, Joghurt',
        amountCents: 500,
        fromAccountId: 3,
        toAccountId: 2,
        categoryIds: [1, 2, 3],
        buyplace: null,
      },
      {
        transferId: 3,
        bookingDateEpochDay: 20747,
        name: 'A longer transfer without categories that also wraps across several lines',
        amountCents: 500,
        fromAccountId: 1,
        toAccountId: 3,
        categoryIds: [],
        buyplace: null,
      },
    ],
  });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(appPath('#/transfers'));
  for (const width of [320, 390, 720]) {
    await page.setViewportSize({ width, height: 844 });
    for (const id of [1, 2, 3]) {
      const card = page.getByTestId(`transfer-card-${id}`);
      await expect(card).toBeVisible();
      const geometry = await card.evaluate((element) => {
        const details = element.querySelector('.transfer-card__details')!.getBoundingClientRect();
        const header = element.querySelector('.transfer-card__header')!.getBoundingClientRect();
        const date = element.querySelector('.transfer-card__date')!.getBoundingClientRect();
        const name = element.querySelector('.transfer-card__name')!.getBoundingClientRect();
        const amount = element.querySelector('.transfer-card__amount')!.getBoundingClientRect();
        const accounts = element.querySelector('.transfer-card__accounts')!.getBoundingClientRect();
        const categories = element
          .querySelector('.transfer-card__categories')
          ?.getBoundingClientRect();
        const badges = [...element.querySelectorAll('.transfer-card__category')].map((badge) =>
          badge.getBoundingClientRect(),
        );
        const rows = badges.filter(
          (badge, index) => index === 0 || badge.top > badges[index - 1].top + 1,
        );
        return {
          dateToName: name.top - date.bottom,
          headerToDetails: details.top - header.bottom,
          nameToAmount: amount.top >= name.bottom ? amount.top - name.bottom : null,
          edge: categories ? details.right - categories.right : null,
          last: badges.length ? details.right - badges[badges.length - 1].right : null,
          wrapped: categories ? categories.top >= accounts.bottom : false,
          accountsToCategories: categories ? categories.top - accounts.bottom : null,
          categoryRowGaps: rows.slice(1).map((row, index) => row.top - rows[index].bottom),
          overflowing: element.scrollWidth > element.clientWidth,
        };
      });
      expect(Math.abs(geometry.dateToName - 4)).toBeLessThan(1);
      expect(Math.abs(geometry.headerToDetails - 4)).toBeLessThan(1);
      if (geometry.nameToAmount !== null)
        expect(Math.abs(geometry.nameToAmount - 4)).toBeLessThan(1);
      expect(geometry.overflowing).toBe(false);
      if (id === 3) {
        expect(geometry.edge).toBeNull();
      } else {
        expect(Math.abs(geometry.edge!)).toBeLessThan(2);
        expect(Math.abs(geometry.last!)).toBeLessThan(2);
        if (geometry.wrapped) expect(Math.abs(geometry.accountsToCategories! - 4)).toBeLessThan(1);
        for (const gap of geometry.categoryRowGaps) expect(Math.abs(gap - 4)).toBeLessThan(1);
        if (width <= 390 && id === 2) expect(geometry.categoryRowGaps.length).toBeGreaterThan(0);
        if (width === 320 && id === 2) expect(geometry.wrapped).toBe(true);
        if (width === 720 && id === 1) expect(geometry.wrapped).toBe(false);
      }
    }
    await page.getByTestId('transfers-route-cards').screenshot({
      path: testInfo.outputPath(`transfer-row-spacing-${width}.png`),
    });
  }
});

test('keeps categories beside the account whenever their natural widths fit', async ({
  page,
}, testInfo) => {
  await page.clock.setFixedTime(new Date('2026-10-21T12:00:00Z'));
  await installReadyAddTransferTestDb(page, {
    forceAlwaysOpen: true,
    accountRows: accounts.map((account) =>
      account.accountId === 3 ? { ...account, name: 'N26 Girokonto' } : account,
    ),
    categoryRows: [
      { categoryId: 1, name: 'Einkauf' },
      { categoryId: 2, name: 'Nahrungsergänzung' },
    ],
    transferRows: [
      {
        transferId: 1,
        bookingDateEpochDay: 20747,
        name: 'Creatin, Vitamin, Magnesium',
        amountCents: 2341,
        fromAccountId: 3,
        toAccountId: 2,
        categoryIds: [1, 2],
        buyplace: '247 Nutrition',
      },
    ],
  });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(appPath('#/transfers'));
  const card = page.getByTestId('transfer-card-1');
  for (const width of [320, 390, 441, 720]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(card).toBeVisible();
    const geometry = await card.evaluate((element) => {
      const details = element.querySelector('.transfer-card__details')!;
      const account = element.querySelector('.transfer-card__account')!.getBoundingClientRect();
      const categories = element
        .querySelector('.transfer-card__categories')!
        .getBoundingClientRect();
      const gap = parseFloat(getComputedStyle(details).columnGap);
      return {
        fits: account.width + categories.width + gap <= details.clientWidth,
        sameRow: categories.top < account.bottom && categories.bottom > account.top,
        overflowing: element.scrollWidth > element.clientWidth,
      };
    });
    expect(geometry.overflowing).toBe(false);
    if (width >= 390) expect(geometry.fits).toBe(true);
    expect(geometry.sameRow).toBe(geometry.fits);
    await card.screenshot({ path: testInfo.outputPath(`transfer-category-fit-${width}.png`) });
  }
});

test('shows relevant transfer accounts and matches internal accents to neutral amounts', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-10-21T12:00:00Z'));
  await installReadyAddTransferTestDb(page, {
    forceAlwaysOpen: true,
    accountRows: [
      ...accounts,
      { accountId: 4, name: 'Wallet', amountCents: 500, accountTypeId: 3 },
    ],
    transferRows: [
      {
        transferId: 1,
        bookingDateEpochDay: 20747,
        name: 'Income',
        amountCents: 500,
        fromAccountId: 1,
        toAccountId: 3,
        categoryIds: [],
        buyplace: null,
      },
      {
        transferId: 2,
        bookingDateEpochDay: 20747,
        name: 'Expense',
        amountCents: 500,
        fromAccountId: 3,
        toAccountId: 2,
        categoryIds: [],
        buyplace: null,
      },
      {
        transferId: 3,
        bookingDateEpochDay: 20747,
        name: 'Internal',
        amountCents: 500,
        fromAccountId: 3,
        toAccountId: 4,
        categoryIds: [],
        buyplace: null,
      },
    ],
  });
  await page.goto(appPath('#/transfers'));
  for (const id of [1, 2]) {
    const labels = page.getByTestId(`transfer-card-${id}`).locator('.transfer-card__accounts');
    await expect(labels.locator('.transfer-card__account')).toHaveText(['Checking account']);
    await expect(labels.locator('.transfer-card__account-arrow')).toHaveCount(0);
  }
  const internal = page.getByTestId('transfer-card-3');
  await expect(internal.locator('.transfer-card__account')).toHaveText([
    'Checking account',
    'Wallet',
  ]);
  await expect(internal.locator('.transfer-card__account-arrow')).toHaveText('→');
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    const colors = await internal.evaluate((element) => ({
      icon: getComputedStyle(element.querySelector('.transfer-card__semantic-icon')!).color,
      amount: getComputedStyle(element.querySelector('.transfer-card__amount')!).color,
    }));
    expect(colors.icon).toBe(colors.amount);
    const incomeIcon = await page
      .getByTestId('transfer-card-1')
      .evaluate(
        (element) =>
          getComputedStyle(element.querySelector('.transfer-card__semantic-icon')!).color,
      );
    expect(colors.icon).not.toBe(incomeIcon);
  }
});
