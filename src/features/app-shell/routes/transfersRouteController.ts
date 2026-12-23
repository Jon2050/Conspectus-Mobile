// Coordinates loading and mapping monthly transfers with account balances and category information.
import {
  PRIMARY_INCOME_ACCOUNT_TYPE_ID,
  PRIMARY_SPENDINGS_ACCOUNT_TYPE_ID,
  isDbRuntimeError,
  type AccountQueryService,
  type CategoryGroupQueryService,
  type CategoryQueryService,
  type TransferMonthQueryService,
} from '@db';
import { type AmountSemantic } from '@shared';
import {
  computeCategoryGroupSummaries,
  computeTransfersMonthlySummary,
  type CategoryGroupSummary,
  type TransfersMonthlySummary,
} from './transfersSummary';

export type TransfersRouteOperation = 'loading' | 'ready' | 'empty' | 'error';

export interface TransfersRouteError {
  readonly message: string;
  readonly messageKey?: string;
  readonly cause?: unknown;
}

export interface TransfersRouteTransfer {
  readonly transferId: number;
  readonly bookingDateEpochDay: number;
  readonly name: string;
  readonly amountCents: number;
  readonly amountSemantic: AmountSemantic;
  readonly fromAccountName: string;
  readonly toAccountName: string;
  readonly categoryNames: readonly string[];
  readonly categoryIds: readonly number[];
  readonly buyplace: string | null;
  readonly fromAccountTypeId: number | null;
  readonly toAccountTypeId: number | null;
}

export interface TransfersRouteState {
  readonly operation: TransfersRouteOperation;
  readonly transfers: readonly TransfersRouteTransfer[];
  readonly summary: TransfersMonthlySummary | null;
  readonly categoryGroups: readonly CategoryGroupSummary[];
  readonly error: TransfersRouteError | null;
}

export type TransfersRouteStateListener = (state: TransfersRouteState) => void;

export interface TransfersRouteController {
  getState(): TransfersRouteState;
  subscribe(listener: TransfersRouteStateListener): () => void;
  load(monthAnchorEpochDay: number, syncErrorMessage?: string | null): Promise<void>;
}

const INITIAL_STATE: TransfersRouteState = {
  operation: 'loading',
  transfers: [],
  summary: null,
  categoryGroups: [],
  error: null,
};

const EMPTY_CATEGORY_GROUP_QUERY_SERVICE: Pick<CategoryGroupQueryService, 'listCategoryGroups'> = {
  listCategoryGroups: () => [],
};

const toTransfersRouteError = (error: unknown, fallbackMessage: string): TransfersRouteError => {
  if (error instanceof Error && error.message.trim().length > 0) {
    return { message: error.message, cause: error };
  }
  return { message: fallbackMessage, cause: error };
};

const isDbRuntimeNotOpenError = (error: unknown): boolean =>
  isDbRuntimeError(error) && error.code === 'db_not_open';

export const createTransfersRouteController = (
  transferMonthQueryService: Pick<TransferMonthQueryService, 'listTransfersByMonth'>,
  accountQueryService: Pick<AccountQueryService, 'listAllAccounts'>,
  categoryQueryService: Pick<CategoryQueryService, 'listAllCategories'>,
  categoryGroupQueryService: Pick<
    CategoryGroupQueryService,
    'listCategoryGroups'
  > = EMPTY_CATEGORY_GROUP_QUERY_SERVICE,
): TransfersRouteController => {
  let state: TransfersRouteState = INITIAL_STATE;
  const listeners = new Set<TransfersRouteStateListener>();

  const emitState = (): void => {
    for (const listener of listeners) {
      listener(state);
    }
  };

  const updateState = (patch: Partial<TransfersRouteState>): void => {
    state = { ...state, ...patch };
    emitState();
  };

  return {
    getState(): TransfersRouteState {
      return state;
    },

    subscribe(listener: TransfersRouteStateListener): () => void {
      listeners.add(listener);
      listener(state);
      return () => {
        listeners.delete(listener);
      };
    },

    async load(monthAnchorEpochDay: number, syncErrorMessage: string | null = null): Promise<void> {
      updateState({
        operation: 'loading',
        transfers: [],
        summary: null,
        categoryGroups: [],
        error: null,
      });

      if (syncErrorMessage !== null && syncErrorMessage.trim().length > 0) {
        updateState({
          operation: 'error',
          transfers: [],
          summary: null,
          categoryGroups: [],
          error: { message: syncErrorMessage },
        });
        return;
      }

      try {
        const rawTransfers = transferMonthQueryService.listTransfersByMonth(monthAnchorEpochDay);
        const rawCategoryGroups = categoryGroupQueryService.listCategoryGroups();

        if (rawTransfers.length === 0) {
          updateState({
            operation: 'empty',
            transfers: [],
            summary: computeTransfersMonthlySummary([]),
            categoryGroups: computeCategoryGroupSummaries([], rawCategoryGroups),
            error: null,
          });
          return;
        }

        const accounts = accountQueryService.listAllAccounts();
        const categories = categoryQueryService.listAllCategories();

        const accountMap = new Map(accounts.map((a) => [a.accountId, a]));
        const categoryMap = new Map(categories.map((c) => [c.categoryId, c.name]));

        const transfers = rawTransfers.map((t): TransfersRouteTransfer => {
          const fromAccount = accountMap.get(t.fromAccountId);
          const toAccount = accountMap.get(t.toAccountId);

          let semantic: AmountSemantic = 'neutral';
          if (
            toAccount?.accountTypeId === PRIMARY_INCOME_ACCOUNT_TYPE_ID ||
            toAccount?.accountTypeId === PRIMARY_SPENDINGS_ACCOUNT_TYPE_ID
          ) {
            semantic = 'negative';
          } else if (
            fromAccount?.accountTypeId === PRIMARY_INCOME_ACCOUNT_TYPE_ID ||
            fromAccount?.accountTypeId === PRIMARY_SPENDINGS_ACCOUNT_TYPE_ID
          ) {
            semantic = 'positive';
          }

          return {
            transferId: t.transferId,
            bookingDateEpochDay: t.bookingDateEpochDay,
            name: t.name,
            amountCents: t.amountCents,
            amountSemantic: semantic,
            fromAccountName: fromAccount?.name ?? `Unknown (${t.fromAccountId})`,
            toAccountName: toAccount?.name ?? `Unknown (${t.toAccountId})`,
            categoryNames: t.categoryIds.map((id) => categoryMap.get(id) ?? `Unknown (${id})`),
            categoryIds: t.categoryIds,
            buyplace: t.buyplace,
            fromAccountTypeId: fromAccount?.accountTypeId ?? null,
            toAccountTypeId: toAccount?.accountTypeId ?? null,
          };
        });

        const summary = computeTransfersMonthlySummary(transfers);
        const categoryGroups = computeCategoryGroupSummaries(transfers, rawCategoryGroups);

        updateState({
          operation: 'ready',
          transfers,
          summary,
          categoryGroups,
          error: null,
        });
      } catch (error) {
        if (isDbRuntimeNotOpenError(error)) {
          updateState({
            operation: 'empty',
            transfers: [],
            summary: null,
            categoryGroups: [],
            error: null,
          });
          return;
        }

        if (error instanceof RangeError) {
          updateState({
            operation: 'error',
            transfers: [],
            summary: null,
            categoryGroups: [],
            error: {
              message: 'Monthly transfer summary exceeds supported range.',
              messageKey: 'transfers.summaryOverflow',
              cause: error,
            },
          });
          return;
        }

        updateState({
          operation: 'error',
          transfers: [],
          summary: null,
          categoryGroups: [],
          error: toTransfersRouteError(error, 'Failed to load transfers for the selected month.'),
        });
      }
    },
  };
};
