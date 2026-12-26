// Keeps the preferred default startup tab in browser storage with safe fallback to Accounts.
import { notifySettingsChanged } from '@shared';

export const STARTUP_TAB_ROUTES = ['accounts', 'transfers', 'add'] as const;

export type StartupTabRouteKey = (typeof STARTUP_TAB_ROUTES)[number];

export const DEFAULT_STARTUP_TAB: StartupTabRouteKey = 'accounts';

const STORAGE_KEY = 'conspectus.startupTab';
const STARTUP_TAB_SET = new Set<string>(STARTUP_TAB_ROUTES);

export const isStartupTabRouteKey = (value: unknown): value is StartupTabRouteKey =>
  typeof value === 'string' && STARTUP_TAB_SET.has(value);

export const readStartupTabPreference = (): StartupTabRouteKey => {
  try {
    if (typeof window !== 'undefined') {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (isStartupTabRouteKey(stored)) {
        return stored;
      }
    }
  } catch {
    // Storage can be unavailable; preserve the existing accounts startup default.
  }

  return DEFAULT_STARTUP_TAB;
};

export const saveStartupTabPreference = (route: StartupTabRouteKey): void => {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(STORAGE_KEY, route);
      notifySettingsChanged();
    }
  } catch {
    // Preference changes remain safe even if browser persistence is blocked.
  }
};
