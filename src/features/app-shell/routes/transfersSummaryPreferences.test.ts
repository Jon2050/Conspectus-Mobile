import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_TRANSFERS_SUMMARY_PREFERENCES,
  readTransfersSummaryPreferences,
  saveTransfersSummaryPreferences,
} from './transfersSummaryPreferences';

afterEach(() => vi.unstubAllGlobals());

describe('transfers summary preferences', () => {
  it('defaults to expenses-only without browser storage', () => {
    expect(readTransfersSummaryPreferences()).toEqual({
      showIncome: false,
      showExpenses: true,
      showBalance: false,
    });
  });

  it('saves and restores boolean flags and recovers from malformed JSON', () => {
    let stored: string | null = null;
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => stored,
        setItem: (_key: string, value: string) => {
          stored = value;
        },
      },
    });

    const custom = { showIncome: true, showExpenses: false, showBalance: true };
    saveTransfersSummaryPreferences(custom);
    expect(readTransfersSummaryPreferences()).toEqual(custom);

    stored = '{"showIncome":true,"showExpenses":"yes"}';
    expect(readTransfersSummaryPreferences()).toEqual({
      showIncome: true,
      showExpenses: true,
      showBalance: false,
    });

    stored = '{corrupted';
    expect(readTransfersSummaryPreferences()).toEqual(DEFAULT_TRANSFERS_SUMMARY_PREFERENCES);
  });

  it('tolerates blocked localStorage', () => {
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => {
          throw new Error('Blocked');
        },
        setItem: () => {
          throw new Error('Blocked');
        },
      },
    });

    expect(readTransfersSummaryPreferences()).toEqual(DEFAULT_TRANSFERS_SUMMARY_PREFERENCES);
    expect(() =>
      saveTransfersSummaryPreferences({ showIncome: true, showExpenses: true, showBalance: true }),
    ).not.toThrow();
  });
});
