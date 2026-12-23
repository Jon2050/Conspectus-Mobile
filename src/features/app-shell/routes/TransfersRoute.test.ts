// Validates TransfersRoute month-navigation and list rendering contracts for M5-06.
import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import type { TransfersRouteController } from './transfersRouteController';

import TransfersRoute from './TransfersRoute.svelte';

describe('TransfersRoute', () => {
  const createMockController = (
    operation: 'loading' | 'ready' | 'empty' | 'error' = 'ready',
    transfers: readonly unknown[] = [],
    overrides: {
      summary?: unknown;
      categoryGroups?: readonly unknown[];
    } = {},
  ) => ({
    getState: vi.fn(() => ({
      operation,
      transfers,
      summary:
        overrides.summary !== undefined
          ? overrides.summary
          : operation === 'ready'
            ? {
                income: { amountCents: 10000, amountSemantic: 'positive' },
                expenses: { amountCents: -4500, amountSemantic: 'negative' },
                balance: { amountCents: 5500, amountSemantic: 'positive' },
              }
            : null,
      categoryGroups: overrides.categoryGroups ?? [],
      error: null,
    })),
    subscribe: vi.fn(() => () => {}),
    load: vi.fn().mockResolvedValue(undefined),
  });

  it('renders month navigation controls and swipe surface', () => {
    const controller = createMockController('ready');
    const { body } = render(TransfersRoute, {
      props: { controller: controller as unknown as TransfersRouteController },
    });

    expect(body).toContain('data-testid="route-transfers"');
    expect(body).toMatch(/<h2[^>]*>Transfers<\/h2>/u);
    expect(body).toContain('data-testid="transfers-sort-button"');
    expect(body).toContain('Sortierung: Älteste oben. Reihenfolge umkehren');
    expect(body).toContain('data-testid="transfers-month-navigation"');
    expect(body).toContain('data-testid="transfers-month-previous-button"');
    expect(body).toContain('data-testid="transfers-month-next-button"');
    expect(body).toContain('aria-label="Vorheriger Monat"');
    expect(body).toContain('aria-label="Nächster Monat"');
    expect(body).toContain('data-testid="transfers-month-label"');
    expect(body).toContain('data-testid="transfers-route-status"');
    expect(body).toContain('data-testid="transfers-month-swipe-surface"');
    expect(body).toContain('aria-label="Wischbereich für Transfermonate"');
    expect(body.indexOf('data-testid="transfers-route-status"')).toBeLessThan(
      body.indexOf('data-testid="transfers-sort-button"'),
    );
    expect(body).toContain('transfers-route__drag-track');
    expect(body).toContain('transform: translateX(0.0px);');
  });

  it('exposes a deterministic YYYY-MM month key marker', () => {
    const controller = createMockController('ready');
    const { body } = render(TransfersRoute, {
      props: { controller: controller as unknown as TransfersRouteController },
    });
    const monthKeyMatch = body.match(/data-month-key="(\d{4}-\d{2})"/u);

    expect(monthKeyMatch).not.toBeNull();
  });

  it('shows loading skeletons when controller is in loading state', () => {
    const controller = createMockController('loading');
    const { body } = render(TransfersRoute, {
      props: { controller: controller as unknown as TransfersRouteController },
    });

    expect(body).toContain('data-testid="transfers-route-loading"');
    expect(body).not.toContain('data-testid="transfers-sort-button"');
  });

  it('hides the sort button when controller is in error state', () => {
    const controller = createMockController('error');
    const { body } = render(TransfersRoute, {
      props: { controller: controller as unknown as TransfersRouteController },
    });

    expect(body).toContain('transfers-route__status--error');
    expect(body).not.toContain('data-testid="transfers-sort-button"');
  });

  it('shows empty state when no transfers exist for the month', () => {
    const controller = createMockController('empty');
    const { body } = render(TransfersRoute, {
      props: { controller: controller as unknown as TransfersRouteController },
    });

    expect(body).toContain('data-testid="transfers-route-empty"');
    expect(body).not.toContain('data-testid="transfers-route-status"');
    expect(body).not.toContain('data-testid="transfers-sort-button"');
    expect(body).not.toContain('Für diesen Monat sind keine Transfers vorhanden.');
    expect(body).toContain('Es gibt keine Transfers für diesen Monat.');
  });

  it.each([
    {
      semantic: 'positive',
      fromName: 'EINNAHMEN',
      toName: 'Checking',
      visible: ['Checking'],
      hidden: ['EINNAHMEN'],
    },
    {
      semantic: 'negative',
      fromName: 'Checking',
      toName: 'AUSGABEN',
      visible: ['Checking'],
      hidden: ['AUSGABEN'],
    },
    {
      semantic: 'neutral',
      fromName: 'Checking',
      toName: 'Wallet',
      visible: ['Checking', 'Wallet'],
      hidden: [],
    },
  ])(
    'renders only relevant accounts for $semantic transfers',
    ({ semantic, fromName, toName, visible, hidden }) => {
      const mockTransfer = {
        transferId: 99,
        bookingDateEpochDay: 20000,
        name: 'Test Transfer',
        amountCents: 5000,
        amountSemantic: semantic,
        fromAccountName: fromName,
        toAccountName: toName,
        categoryNames: [],
        categoryIds: [],
        buyplace: 'Local Market',
      };

      const controller = createMockController('ready', [mockTransfer]);
      const { body } = render(TransfersRoute, {
        props: { controller: controller as unknown as TransfersRouteController },
      });

      for (const name of visible) expect(body).toContain(name);
      for (const name of hidden) expect(body).not.toContain(name);
      expect(body.includes('transfer-card__account-arrow')).toBe(semantic === 'neutral');
      expect(body).toContain('(Local Market)</span>\u00a0');
      expect(body).toContain('Test Transfer');
      expect(body).not.toContain('Ort:');
    },
  );

  it('renders only enabled summary metrics and omits the summary strip when all are disabled', () => {
    const controller = createMockController('ready');

    const defaultView = render(TransfersRoute, {
      props: { controller: controller as unknown as TransfersRouteController },
    }).body;
    expect(defaultView).toContain('data-testid="transfers-monthly-summary"');
    expect(defaultView).not.toContain('data-testid="transfers-summary-income"');
    expect(defaultView).toContain('data-testid="transfers-summary-expenses"');
    expect(defaultView).toContain('-45,00\u00a0€');
    expect(defaultView).not.toContain('data-testid="transfers-summary-balance"');

    const allEnabled = render(TransfersRoute, {
      props: {
        controller: controller as unknown as TransfersRouteController,
        summaryPreferences: { showIncome: true, showExpenses: true, showBalance: true },
      },
    }).body;
    expect(allEnabled).toContain('data-testid="transfers-summary-income"');
    expect(allEnabled).toContain('+100,00\u00a0€');
    expect(allEnabled).toContain('data-testid="transfers-summary-expenses"');
    expect(allEnabled).toContain('data-testid="transfers-summary-balance"');
    expect(allEnabled).toContain('+55,00\u00a0€');

    const allDisabled = render(TransfersRoute, {
      props: {
        controller: controller as unknown as TransfersRouteController,
        summaryPreferences: { showIncome: false, showExpenses: false, showBalance: false },
      },
    }).body;
    expect(allDisabled).not.toContain('data-testid="transfers-monthly-summary"');
  });

  it('renders collapsible category groups when configured in the database', () => {
    const controller = createMockController('ready', [], {
      categoryGroups: [
        {
          categoryGroupId: 1,
          name: 'Alltag',
          categoryIds: [10],
          amountCents: -2500,
          amountSemantic: 'negative',
        },
        {
          categoryGroupId: 2,
          name: 'Urlaub',
          categoryIds: [20],
          amountCents: 0,
          amountSemantic: 'neutral',
        },
      ],
    });

    const { body } = render(TransfersRoute, {
      props: { controller: controller as unknown as TransfersRouteController },
    });

    expect(body).toContain('data-testid="transfers-category-groups"');
    expect(body).toContain('Kategoriengruppen');
    expect(body).toContain('data-testid="transfers-category-group-1"');
    expect(body).toContain('Alltag');
    expect(body).toContain('-25,00\u00a0€');
    expect(body).toContain('data-testid="transfers-category-group-2"');
    expect(body).toContain('Urlaub');
    expect(body).toContain('0,00\u00a0€');
  });

  it('renders semantic direction badges on transfer cards with inflow/outflow arrows', () => {
    const controller = createMockController('ready', [
      {
        transferId: 1,
        bookingDateEpochDay: 20000,
        name: 'Gehalt',
        amountCents: 200000,
        amountSemantic: 'positive',
        fromAccountName: 'EINNAHMEN',
        toAccountName: 'Giro',
        categoryNames: [],
        categoryIds: [],
        buyplace: null,
      },
      {
        transferId: 2,
        bookingDateEpochDay: 20000,
        name: 'Miete',
        amountCents: 80000,
        amountSemantic: 'negative',
        fromAccountName: 'Giro',
        toAccountName: 'AUSGABEN',
        categoryNames: [],
        categoryIds: [],
        buyplace: null,
      },
    ]);

    const { body } = render(TransfersRoute, {
      props: { controller: controller as unknown as TransfersRouteController },
    });

    expect(body).toContain('semantic-badge--positive');
    expect(body).toContain('M11.5 4.5L4.5 11.5');
    expect(body).toContain('semantic-badge--negative');
    expect(body).toContain('M4.5 11.5L11.5 4.5');
  });
});
