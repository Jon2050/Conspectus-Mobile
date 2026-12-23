import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_STARTUP_TAB,
  isStartupTabRouteKey,
  readStartupTabPreference,
  saveStartupTabPreference,
} from './startupTabPreference';

afterEach(() => vi.unstubAllGlobals());

describe('startup tab preference', () => {
  it('defaults to accounts without browser storage', () => {
    expect(readStartupTabPreference()).toBe(DEFAULT_STARTUP_TAB);
  });

  it('persists allowed startup tabs and falls back safely on invalid values', () => {
    let stored: string | null = null;
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => stored,
        setItem: (_key: string, value: string) => {
          stored = value;
        },
      },
    });

    for (const tab of ['accounts', 'transfers', 'add'] as const) {
      saveStartupTabPreference(tab);
      expect(readStartupTabPreference()).toBe(tab);
    }

    stored = 'settings';
    expect(readStartupTabPreference()).toBe('accounts');
    stored = 'not-a-route';
    expect(readStartupTabPreference()).toBe('accounts');
  });

  it('tolerates unavailable or throwing localStorage', () => {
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

    expect(readStartupTabPreference()).toBe('accounts');
    expect(() => saveStartupTabPreference('transfers')).not.toThrow();
  });

  it('validates allowed startup tab keys', () => {
    expect(isStartupTabRouteKey('accounts')).toBe(true);
    expect(isStartupTabRouteKey('transfers')).toBe(true);
    expect(isStartupTabRouteKey('add')).toBe(true);
    expect(isStartupTabRouteKey('settings')).toBe(false);
    expect(isStartupTabRouteKey(null)).toBe(false);
  });
});
