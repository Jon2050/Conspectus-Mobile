import { describe, expect, it } from 'vitest';
import type { CategoryGroupRecord } from '@db';
import type { TransfersRouteTransfer } from './transfersRouteController';
import {
  computeCategoryGroupSummaries,
  computeTransfersMonthlySummary,
  filterTransfersByCategoryGroup,
} from './transfersSummary';

const makeTransfer = (
  overrides: Partial<TransfersRouteTransfer> & { transferId: number },
): TransfersRouteTransfer => ({
  bookingDateEpochDay: 20700,
  name: 'Transfer',
  amountCents: 1000,
  amountSemantic: 'negative',
  fromAccountName: 'Checking',
  toAccountName: 'AUSGABEN',
  categoryNames: [],
  categoryIds: [],
  buyplace: null,
  fromAccountTypeId: 3,
  toAccountTypeId: 2,
  ...overrides,
});

describe('transfersSummary', () => {
  it('computes monthly income, expenses, and balance while excluding internal transfers', () => {
    const transfers = [
      makeTransfer({ transferId: 1, amountCents: 300000, amountSemantic: 'positive' }),
      makeTransfer({ transferId: 2, amountCents: 4265, amountSemantic: 'negative' }),
      makeTransfer({ transferId: 3, amountCents: 1500, amountSemantic: 'negative' }),
      makeTransfer({ transferId: 4, amountCents: 50000, amountSemantic: 'neutral' }),
    ];

    expect(computeTransfersMonthlySummary(transfers)).toEqual({
      income: { amountCents: 300000, amountSemantic: 'positive' },
      expenses: { amountCents: -5765, amountSemantic: 'negative' },
      balance: { amountCents: 294235, amountSemantic: 'positive' },
    });
  });

  it('returns neutral zero metrics for empty or internal-only months', () => {
    const internalOnly = [
      makeTransfer({ transferId: 1, amountCents: 5000, amountSemantic: 'neutral' }),
    ];

    expect(computeTransfersMonthlySummary(internalOnly)).toEqual({
      income: { amountCents: 0, amountSemantic: 'neutral' },
      expenses: { amountCents: 0, amountSemantic: 'neutral' },
      balance: { amountCents: 0, amountSemantic: 'neutral' },
    });
  });

  it('computes category group sums counting multi-category transfers once and excluding internal transfers', () => {
    const groups: readonly CategoryGroupRecord[] = [
      { categoryGroupId: 1, name: 'Alltag', categoryIds: [10, 11] },
      { categoryGroupId: 2, name: 'Wohnen', categoryIds: [20] },
      { categoryGroupId: 3, name: 'Urlaub', categoryIds: [30] },
    ];
    const transfers = [
      makeTransfer({
        transferId: 1,
        amountCents: 2500,
        amountSemantic: 'negative',
        categoryIds: [10, 11],
      }),
      makeTransfer({
        transferId: 2,
        amountCents: 500,
        amountSemantic: 'positive',
        categoryIds: [11],
      }),
      makeTransfer({
        transferId: 3,
        amountCents: 80000,
        amountSemantic: 'negative',
        categoryIds: [20],
      }),
      makeTransfer({
        transferId: 4,
        amountCents: 10000,
        amountSemantic: 'neutral',
        categoryIds: [10, 30],
      }),
    ];

    expect(computeCategoryGroupSummaries(transfers, groups)).toEqual([
      {
        categoryGroupId: 1,
        name: 'Alltag',
        categoryIds: [10, 11],
        amountCents: -2000,
        amountSemantic: 'negative',
      },
      {
        categoryGroupId: 2,
        name: 'Wohnen',
        categoryIds: [20],
        amountCents: -80000,
        amountSemantic: 'negative',
      },
      {
        categoryGroupId: 3,
        name: 'Urlaub',
        categoryIds: [30],
        amountCents: 0,
        amountSemantic: 'neutral',
      },
    ]);
  });

  it('filters transfers by selected category group without including internal transfers', () => {
    const groups: readonly CategoryGroupRecord[] = [
      { categoryGroupId: 1, name: 'Alltag', categoryIds: [10, 11] },
    ];
    const transfers = [
      makeTransfer({ transferId: 1, amountSemantic: 'negative', categoryIds: [10, 11] }),
      makeTransfer({ transferId: 2, amountSemantic: 'positive', categoryIds: [11] }),
      makeTransfer({ transferId: 3, amountSemantic: 'neutral', categoryIds: [10] }),
      makeTransfer({ transferId: 4, amountSemantic: 'negative', categoryIds: [99] }),
    ];

    expect(
      filterTransfersByCategoryGroup(transfers, groups, null).map((t) => t.transferId),
    ).toEqual([1, 2, 3, 4]);
    expect(filterTransfersByCategoryGroup(transfers, groups, 1).map((t) => t.transferId)).toEqual([
      1, 2,
    ]);
    expect(filterTransfersByCategoryGroup(transfers, groups, 999).map((t) => t.transferId)).toEqual(
      [1, 2, 3, 4],
    );
  });

  it('throws RangeError on unsafe cent sums', () => {
    const transfers = [
      makeTransfer({
        transferId: 1,
        amountCents: Number.MAX_SAFE_INTEGER,
        amountSemantic: 'positive',
      }),
      makeTransfer({ transferId: 2, amountCents: 1, amountSemantic: 'positive' }),
    ];

    expect(() => computeTransfersMonthlySummary(transfers)).toThrowError(RangeError);
  });
});
