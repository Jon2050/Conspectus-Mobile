// Resolves template and deep-link values against the currently available accounts and categories.
import { formatAmountInputDigits } from './addTransferAmountInput';
import {
  createInitialFormFields,
  NO_CATEGORY_SELECTED,
  type AddTransferFormFields,
} from './addTransferFormState';
import type { AddTransferOptionsState } from './transferOptions';

export interface AddTransferPrefill {
  readonly name: string;
  readonly buyplace: string;
  readonly amountCents: number | null;
  readonly fromAccountId: number | null;
  readonly toAccountId: number | null;
  readonly categoryIds: readonly number[];
}

export interface ResolvedAddTransferPrefill {
  readonly fields: AddTransferFormFields;
  /** True when a deleted or hidden account or category had to be left out. */
  readonly hasUnavailableReferences: boolean;
}

/** Builds a fresh form dated today; unavailable references stay empty instead of being guessed. */
export const resolveAddTransferPrefill = (
  prefill: AddTransferPrefill,
  options: Pick<
    AddTransferOptionsState,
    'fromAccountOptions' | 'toAccountOptions' | 'categoryOptions'
  >,
): ResolvedAddTransferPrefill => {
  const fromAccountIsAvailable = options.fromAccountOptions.some(
    (account) => account.accountId === prefill.fromAccountId,
  );
  const toAccountIsAvailable = options.toAccountOptions.some(
    (account) => account.accountId === prefill.toAccountId,
  );
  const categoryIds = prefill.categoryIds.filter((categoryId) =>
    options.categoryOptions.some((category) => category.categoryId === categoryId),
  );

  return {
    fields: {
      ...createInitialFormFields(),
      name: prefill.name,
      buyplace: prefill.buyplace,
      amount: prefill.amountCents === null ? '' : formatAmountInputDigits(`${prefill.amountCents}`),
      fromAccountId: fromAccountIsAvailable ? prefill.fromAccountId : null,
      toAccountId: toAccountIsAvailable ? prefill.toAccountId : null,
      category1Id: categoryIds[0] ?? NO_CATEGORY_SELECTED,
      category2Id: categoryIds[1] ?? NO_CATEGORY_SELECTED,
      category3Id: categoryIds[2] ?? NO_CATEGORY_SELECTED,
    },
    hasUnavailableReferences:
      (prefill.fromAccountId !== null && !fromAccountIsAvailable) ||
      (prefill.toAccountId !== null && !toAccountIsAvailable) ||
      categoryIds.length !== prefill.categoryIds.length,
  };
};
