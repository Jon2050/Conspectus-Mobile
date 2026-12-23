// Loads visible account rows from the DB query service and exposes route-ready view models.
import { isDbRuntimeError, type AccountQueryService, type AccountRecord } from '@db';
import { deriveAmountSemantic, sumCents, type AmountSemantic } from '@shared';

export type AccountsRouteOperation = 'loading' | 'ready' | 'empty' | 'error';

export interface AccountsRouteError {
  readonly message: string;
  readonly messageKey?: string;
  readonly cause?: unknown;
}

export interface AccountsRouteAccount {
  readonly accountId: number;
  readonly name: string;
  readonly amountCents: number;
  readonly amountSemantic: AmountSemantic;
}

export interface AccountsTotalBalance {
  readonly amountCents: number;
  readonly amountSemantic: AmountSemantic;
}

export interface AccountsRouteState {
  readonly operation: AccountsRouteOperation;
  readonly accounts: readonly AccountsRouteAccount[];
  readonly totalBalance: AccountsTotalBalance | null;
  readonly error: AccountsRouteError | null;
}

export type AccountsRouteStateListener = (state: AccountsRouteState) => void;

export interface AccountsRouteController {
  getState(): AccountsRouteState;
  subscribe(listener: AccountsRouteStateListener): () => void;
  load(syncErrorMessage?: string | null): Promise<void>;
}

const INITIAL_STATE: AccountsRouteState = {
  operation: 'loading',
  accounts: [],
  totalBalance: null,
  error: null,
};

const toAccountsRouteError = (error: unknown, fallbackMessage: string): AccountsRouteError => {
  if (error instanceof Error && error.message.trim().length > 0) {
    return {
      message: error.message,
      cause: error,
    };
  }

  return {
    message: fallbackMessage,
    cause: error,
  };
};

const isDbRuntimeNotOpenError = (error: unknown): boolean =>
  isDbRuntimeError(error) && error.code === 'db_not_open';

const toRouteAccount = (account: AccountRecord): AccountsRouteAccount => {
  const semantic = deriveAmountSemantic(account.amountCents);
  return {
    accountId: account.accountId,
    name: account.name,
    amountCents: account.amountCents,
    amountSemantic: semantic,
  };
};

export const createAccountsRouteController = (
  accountQueryService: Pick<AccountQueryService, 'listVisibleNonPrimaryAccounts'>,
): AccountsRouteController => {
  let state: AccountsRouteState = INITIAL_STATE;
  const listeners = new Set<AccountsRouteStateListener>();

  const emitState = (): void => {
    for (const listener of listeners) {
      listener(state);
    }
  };

  const updateState = (patch: Partial<AccountsRouteState>): void => {
    state = {
      ...state,
      ...patch,
    };
    emitState();
  };

  return {
    getState(): AccountsRouteState {
      return state;
    },

    subscribe(listener: AccountsRouteStateListener): () => void {
      listeners.add(listener);
      listener(state);

      return () => {
        listeners.delete(listener);
      };
    },

    async load(syncErrorMessage: string | null = null): Promise<void> {
      updateState({
        operation: 'loading',
        accounts: [],
        totalBalance: null,
        error: null,
      });

      if (syncErrorMessage !== null && syncErrorMessage.trim().length > 0) {
        updateState({
          operation: 'error',
          accounts: [],
          totalBalance: null,
          error: { message: syncErrorMessage },
        });
        return;
      }

      try {
        const accounts = accountQueryService.listVisibleNonPrimaryAccounts().map(toRouteAccount);
        if (accounts.length === 0) {
          updateState({
            operation: 'empty',
            accounts: [],
            totalBalance: null,
            error: null,
          });
          return;
        }

        const totalCents = sumCents(accounts.map((account) => account.amountCents));
        updateState({
          operation: 'ready',
          accounts,
          totalBalance: {
            amountCents: totalCents,
            amountSemantic: deriveAmountSemantic(totalCents),
          },
          error: null,
        });
      } catch (error) {
        if (isDbRuntimeNotOpenError(error)) {
          updateState({
            operation: 'empty',
            accounts: [],
            totalBalance: null,
            error: null,
          });
          return;
        }

        if (error instanceof RangeError) {
          updateState({
            operation: 'error',
            accounts: [],
            totalBalance: null,
            error: {
              message: 'Account balance total exceeds supported range.',
              messageKey: 'accounts.totalOverflow',
              cause: error,
            },
          });
          return;
        }

        updateState({
          operation: 'error',
          accounts: [],
          totalBalance: null,
          error: toAccountsRouteError(error, 'Failed to load visible non-primary accounts.'),
        });
      }
    },
  };
};
