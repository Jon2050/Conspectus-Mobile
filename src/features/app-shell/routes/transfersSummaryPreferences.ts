// Persists per-browser visibility toggles for the monthly summary strip on Transfers.
import { notifySettingsChanged } from '@shared';

export interface TransfersSummaryPreferences {
  readonly showIncome: boolean;
  readonly showExpenses: boolean;
  readonly showBalance: boolean;
}

export const DEFAULT_TRANSFERS_SUMMARY_PREFERENCES: TransfersSummaryPreferences = Object.freeze({
  showIncome: false,
  showExpenses: true,
  showBalance: false,
});

const STORAGE_KEY = 'conspectus.transfersSummaryPreferences';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

export const readTransfersSummaryPreferences = (): TransfersSummaryPreferences => {
  try {
    if (typeof window === 'undefined') {
      return DEFAULT_TRANSFERS_SUMMARY_PREFERENCES;
    }

    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) {
      return DEFAULT_TRANSFERS_SUMMARY_PREFERENCES;
    }

    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) {
      return DEFAULT_TRANSFERS_SUMMARY_PREFERENCES;
    }

    return {
      showIncome:
        typeof parsed.showIncome === 'boolean'
          ? parsed.showIncome
          : DEFAULT_TRANSFERS_SUMMARY_PREFERENCES.showIncome,
      showExpenses:
        typeof parsed.showExpenses === 'boolean'
          ? parsed.showExpenses
          : DEFAULT_TRANSFERS_SUMMARY_PREFERENCES.showExpenses,
      showBalance:
        typeof parsed.showBalance === 'boolean'
          ? parsed.showBalance
          : DEFAULT_TRANSFERS_SUMMARY_PREFERENCES.showBalance,
    };
  } catch {
    return DEFAULT_TRANSFERS_SUMMARY_PREFERENCES;
  }
};

export const saveTransfersSummaryPreferences = (preferences: TransfersSummaryPreferences): void => {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
      notifySettingsChanged();
    }
  } catch {
    // Summary visibility controls remain usable in memory even when persistence is blocked.
  }
};
