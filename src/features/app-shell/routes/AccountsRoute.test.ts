// Verifies the AccountsRoute renders loading, empty, error, and ready states with stable hooks.
import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';

import AccountsRoute from './AccountsRoute.svelte';
import type { AccountsRouteController, AccountsRouteState } from './accountsRouteController';

const createMockController = (state: AccountsRouteState): AccountsRouteController => ({
  getState: () => state,
  subscribe: (listener) => {
    listener(state);
    return () => {};
  },
  load: vi.fn(async () => {}),
});

describe('AccountsRoute', () => {
  it('renders loading state with skeleton cards', () => {
    const { body } = render(AccountsRoute, {
      props: {
        controller: createMockController({
          operation: 'loading',
          accounts: [],
          totalBalance: null,
          error: null,
        }),
      },
    });

    expect(body).toContain('data-testid="route-accounts"');
    expect(body).toContain('<h2>Konten</h2>');
    expect(body).toContain('data-testid="accounts-route-status"');
    expect(body).toContain('Konten werden geladen...');
    expect(body).toContain('data-testid="accounts-route-loading"');
    expect(body).not.toContain('data-testid="accounts-total-balance"');
  });

  it('renders an empty state when no accounts are returned', () => {
    const { body } = render(AccountsRoute, {
      props: {
        controller: createMockController({
          operation: 'empty',
          accounts: [],
          totalBalance: null,
          error: null,
        }),
      },
    });

    expect(body).toContain('data-testid="accounts-route-empty"');
    expect(body).toContain('Es wurden noch keine passenden Konten gefunden');
    expect(body).not.toContain('data-testid="accounts-total-balance"');
  });

  it('renders an error state with alert semantics', () => {
    const { body } = render(AccountsRoute, {
      props: {
        controller: createMockController({
          operation: 'error',
          accounts: [],
          totalBalance: null,
          error: {
            message: 'Mock account query failure.',
            cause: new Error('Mock account query failure.'),
          },
        }),
      },
    });

    expect(body).toContain('role="alert"');
    expect(body).toContain('Der Vorgang konnte nicht abgeschlossen werden. Versuche es erneut.');
    expect(body).not.toContain('data-testid="accounts-total-balance"');
  });

  it('renders a localized overflow message when total balance exceeds safe integers', () => {
    const { body } = render(AccountsRoute, {
      props: {
        controller: createMockController({
          operation: 'error',
          accounts: [],
          totalBalance: null,
          error: {
            message: 'Account balance total exceeds supported range.',
            messageKey: 'accounts.totalOverflow',
            cause: new RangeError('Overflow'),
          },
        }),
      },
    });

    expect(body).toContain('role="alert"');
    expect(body).toContain('Die Gesamtsumme überschreitet den unterstützten Wertebereich.');
    expect(body).not.toContain('data-testid="accounts-total-balance"');
  });

  it('renders ready account cards with the total balance card above them', () => {
    const { body } = render(AccountsRoute, {
      props: {
        controller: createMockController({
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
        }),
      },
    });

    expect(body).toContain('data-testid="accounts-total-balance"');
    expect(body).toContain('Gesamtvermögen');
    expect(body).toContain('-85,00\u00A0€');
    expect(body.indexOf('data-testid="accounts-total-balance"')).toBeLessThan(
      body.indexOf('data-testid="accounts-route-cards"'),
    );
    expect(body).toContain('data-testid="accounts-route-cards"');
    expect(body).toContain('data-testid="account-card-12"');
    expect(body).toContain('data-testid="account-amount-positive-12"');
    expect(body).toContain('data-amount-semantic="positive"');
    expect(body).toContain('+12,50\u00A0€');
    expect(body).toContain('data-testid="account-amount-negative-18"');
    expect(body).toContain('data-amount-semantic="negative"');
    expect(body).toContain('-97,50\u00A0€');
    expect(body).toContain('data-testid="account-amount-neutral-19"');
    expect(body).toContain('data-amount-semantic="neutral"');
    expect(body).toContain('0,00\u00A0€');
  });
});
