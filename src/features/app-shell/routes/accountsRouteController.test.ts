// Verifies account-route load state transitions and view-model mapping.
import { describe, expect, it, vi } from 'vitest';

import { DbRuntimeError } from '@db';
import { createAccountsRouteController, type AccountsRouteState } from './accountsRouteController';

const getStateSnapshot = (state: AccountsRouteState): AccountsRouteState => ({
  operation: state.operation,
  accounts: state.accounts.map((account) => ({
    accountId: account.accountId,
    name: account.name,
    amountCents: account.amountCents,
    amountSemantic: account.amountSemantic,
  })),
  totalBalance: state.totalBalance ? { ...state.totalBalance } : null,
  error:
    state.error === null
      ? null
      : {
          message: state.error.message,
          ...(state.error.messageKey === undefined ? {} : { messageKey: state.error.messageKey }),
          cause: state.error.cause,
        },
});

describe('accounts route controller', () => {
  it('loads account rows into ready cards with signed net total and semantics', async () => {
    const listVisibleNonPrimaryAccounts = vi.fn(() => [
      { accountId: 12, name: 'Cash', amountCents: 1250, accountTypeId: null },
      { accountId: 18, name: 'Loan', amountCents: -9750, accountTypeId: null },
      { accountId: 19, name: 'Offset', amountCents: 0, accountTypeId: null },
    ]);
    const controller = createAccountsRouteController({ listVisibleNonPrimaryAccounts });

    expect(controller.getState()).toEqual({
      operation: 'loading',
      accounts: [],
      totalBalance: null,
      error: null,
    });

    await controller.load();

    expect(listVisibleNonPrimaryAccounts).toHaveBeenCalledTimes(1);
    expect(getStateSnapshot(controller.getState())).toEqual({
      operation: 'ready',
      accounts: [
        {
          accountId: 12,
          name: 'Cash',
          amountCents: 1250,
          amountSemantic: 'positive',
        },
        {
          accountId: 18,
          name: 'Loan',
          amountCents: -9750,
          amountSemantic: 'negative',
        },
        {
          accountId: 19,
          name: 'Offset',
          amountCents: 0,
          amountSemantic: 'neutral',
        },
      ],
      totalBalance: {
        amountCents: -8500,
        amountSemantic: 'negative',
      },
      error: null,
    });
  });

  it.each([
    {
      label: 'positive net total',
      amounts: [1500, 2500],
      expected: { amountCents: 4000, amountSemantic: 'positive' },
    },
    {
      label: 'zero net total',
      amounts: [2500, -2500],
      expected: { amountCents: 0, amountSemantic: 'neutral' },
    },
  ])('computes $label across visible accounts', async ({ amounts, expected }) => {
    const controller = createAccountsRouteController({
      listVisibleNonPrimaryAccounts: () =>
        amounts.map((amountCents, index) => ({
          accountId: index + 1,
          name: `Account ${index + 1}`,
          amountCents,
          accountTypeId: 3,
        })),
    });

    await controller.load();

    expect(controller.getState().totalBalance).toEqual(expected);
  });

  it('fails safely with a localized range error when total sum exceeds safe integers', async () => {
    const controller = createAccountsRouteController({
      listVisibleNonPrimaryAccounts: () => [
        { accountId: 1, name: 'Big', amountCents: Number.MAX_SAFE_INTEGER, accountTypeId: 3 },
        { accountId: 2, name: 'More', amountCents: 1, accountTypeId: 3 },
      ],
    });

    await controller.load();

    expect(controller.getState()).toEqual({
      operation: 'error',
      accounts: [],
      totalBalance: null,
      error: {
        message: 'Account balance total exceeds supported range.',
        messageKey: 'accounts.totalOverflow',
        cause: expect.any(RangeError),
      },
    });
  });

  it('moves to an empty state when the query returns no accounts', async () => {
    const listVisibleNonPrimaryAccounts = vi.fn(() => []);
    const controller = createAccountsRouteController({ listVisibleNonPrimaryAccounts });

    await controller.load();

    expect(controller.getState()).toEqual({
      operation: 'empty',
      accounts: [],
      totalBalance: null,
      error: null,
    });
  });

  it('captures query failures as an error state', async () => {
    const queryError = new Error('Mock account query failure.');
    const listVisibleNonPrimaryAccounts = vi.fn(() => {
      throw queryError;
    });
    const controller = createAccountsRouteController({ listVisibleNonPrimaryAccounts });

    await controller.load();

    expect(controller.getState()).toEqual({
      operation: 'error',
      accounts: [],
      totalBalance: null,
      error: {
        message: 'Mock account query failure.',
        cause: queryError,
      },
    });
  });

  it('treats a db_not_open query failure as an empty state without a sync error', async () => {
    const listVisibleNonPrimaryAccounts = vi.fn(() => {
      throw new DbRuntimeError('db_not_open', 'SQLite runtime is not open.');
    });
    const controller = createAccountsRouteController({ listVisibleNonPrimaryAccounts });

    await controller.load();

    expect(controller.getState()).toEqual({
      operation: 'empty',
      accounts: [],
      totalBalance: null,
      error: null,
    });
  });

  it('surfaces the startup sync error without querying stale account data', async () => {
    const listVisibleNonPrimaryAccounts = vi.fn(() => [
      { accountId: 12, name: 'Stale account', amountCents: 1250, accountTypeId: null },
    ]);
    const controller = createAccountsRouteController({ listVisibleNonPrimaryAccounts });

    await controller.load('Connection is required to load the database.');

    expect(listVisibleNonPrimaryAccounts).not.toHaveBeenCalled();
    expect(controller.getState()).toEqual({
      operation: 'error',
      accounts: [],
      totalBalance: null,
      error: { message: 'Connection is required to load the database.' },
    });
  });

  it('does not treat duck-typed db_not_open objects as DB runtime errors', async () => {
    const queryError = {
      code: 'db_not_open',
      message: 'Duck typed runtime error.',
    };
    const listVisibleNonPrimaryAccounts = vi.fn(() => {
      throw queryError;
    });
    const controller = createAccountsRouteController({ listVisibleNonPrimaryAccounts });

    await controller.load();

    expect(controller.getState()).toEqual({
      operation: 'error',
      accounts: [],
      totalBalance: null,
      error: {
        message: 'Failed to load visible non-primary accounts.',
        cause: queryError,
      },
    });
  });
});
