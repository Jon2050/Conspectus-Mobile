// Computes monthly transfer summaries and desktop-compatible category-group totals/filtering.
import type { CategoryGroupRecord } from '@db';
import { deriveAmountSemantic, sumCents, type AmountSemantic } from '@shared';

import type { TransfersRouteTransfer } from './transfersRouteController';

export interface SummaryMetric {
  readonly amountCents: number;
  readonly amountSemantic: AmountSemantic;
}

export interface TransfersMonthlySummary {
  readonly income: SummaryMetric;
  readonly expenses: SummaryMetric;
  readonly balance: SummaryMetric;
}

export interface CategoryGroupSummary {
  readonly categoryGroupId: number;
  readonly name: string;
  readonly categoryIds: readonly number[];
  readonly amountCents: number;
  readonly amountSemantic: AmountSemantic;
}

const toMetric = (amountCents: number): SummaryMetric => ({
  amountCents,
  amountSemantic: deriveAmountSemantic(amountCents),
});

export const computeTransfersMonthlySummary = (
  transfers: readonly TransfersRouteTransfer[],
): TransfersMonthlySummary => {
  const incomeAmounts: number[] = [];
  const expenseAmounts: number[] = [];

  for (const transfer of transfers) {
    if (transfer.amountSemantic === 'positive') {
      incomeAmounts.push(transfer.amountCents);
    } else if (transfer.amountSemantic === 'negative') {
      expenseAmounts.push(-transfer.amountCents);
    }
  }

  const incomeCents = sumCents(incomeAmounts);
  const signedExpensesCents = sumCents(expenseAmounts);
  const balanceCents = sumCents([incomeCents, signedExpensesCents]);

  return {
    income: toMetric(incomeCents),
    expenses: toMetric(signedExpensesCents),
    balance: toMetric(balanceCents),
  };
};

const matchesCategoryGroup = (
  transfer: TransfersRouteTransfer,
  groupCategoryIds: ReadonlySet<number>,
): boolean =>
  transfer.amountSemantic !== 'neutral' &&
  transfer.categoryIds.some((categoryId) => groupCategoryIds.has(categoryId));

export const computeCategoryGroupSummaries = (
  transfers: readonly TransfersRouteTransfer[],
  categoryGroups: readonly CategoryGroupRecord[],
): readonly CategoryGroupSummary[] =>
  categoryGroups.map((group) => {
    const groupCategoryIds = new Set(group.categoryIds);
    const signedAmounts: number[] = [];

    for (const transfer of transfers) {
      if (!matchesCategoryGroup(transfer, groupCategoryIds)) {
        continue;
      }

      signedAmounts.push(
        transfer.amountSemantic === 'positive' ? transfer.amountCents : -transfer.amountCents,
      );
    }

    const amountCents = sumCents(signedAmounts);
    return {
      categoryGroupId: group.categoryGroupId,
      name: group.name,
      categoryIds: group.categoryIds,
      amountCents,
      amountSemantic: deriveAmountSemantic(amountCents),
    };
  });

export const filterTransfersByCategoryGroup = (
  transfers: readonly TransfersRouteTransfer[],
  categoryGroups: readonly CategoryGroupRecord[],
  selectedCategoryGroupId: number | null,
): readonly TransfersRouteTransfer[] => {
  if (selectedCategoryGroupId === null) {
    return transfers;
  }

  const selectedGroup = categoryGroups.find(
    (group) => group.categoryGroupId === selectedCategoryGroupId,
  );
  if (selectedGroup === undefined) {
    return transfers;
  }

  const groupCategoryIds = new Set(selectedGroup.categoryIds);
  return transfers.filter((transfer) => matchesCategoryGroup(transfer, groupCategoryIds));
};
