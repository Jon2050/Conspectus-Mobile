// Verifies route parsing and bottom-navigation metadata contracts for hash-based routing.
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  APP_ROUTES,
  createHashRouteStore,
  DEFAULT_ROUTE,
  resolveRouteFromHash,
  toRouteHash,
} from './hashRouting';

afterEach(() => vi.unstubAllGlobals());

describe('hashRouting', () => {
  it('resolves known routes from hash URLs', () => {
    expect(resolveRouteFromHash('#/accounts')).toBe('accounts');
    expect(resolveRouteFromHash('#/transfers')).toBe('transfers');
    expect(resolveRouteFromHash('#/add')).toBe('add');
    expect(resolveRouteFromHash('#/settings')).toBe('settings');
  });

  it('resolves fallback route for invalid hashes', () => {
    expect(resolveRouteFromHash('')).toBe(DEFAULT_ROUTE);
    expect(resolveRouteFromHash('#/')).toBe(DEFAULT_ROUTE);
    expect(resolveRouteFromHash('#/unknown')).toBe(DEFAULT_ROUTE);
    expect(resolveRouteFromHash('#/transfers/details')).toBe('transfers');
    expect(resolveRouteFromHash('#/settings?tab=general')).toBe('settings');
    expect(resolveRouteFromHash('#/add#dialog')).toBe('add');
  });

  it('falls back safely for malformed hash values', () => {
    expect(resolveRouteFromHash(undefined)).toBe(DEFAULT_ROUTE);
    expect(resolveRouteFromHash(null)).toBe(DEFAULT_ROUTE);
    expect(resolveRouteFromHash(123)).toBe(DEFAULT_ROUTE);
    expect(resolveRouteFromHash({ hash: '#/accounts' })).toBe(DEFAULT_ROUTE);
  });

  it('builds hash URLs for known routes', () => {
    expect(toRouteHash('accounts')).toBe('#/accounts');
    expect(toRouteHash('transfers')).toBe('#/transfers');
    expect(toRouteHash('add')).toBe('#/add');
    expect(toRouteHash('settings')).toBe('#/settings');
  });

  it('exposes per-route icon metadata for the bottom navigation', () => {
    expect(APP_ROUTES).toEqual([
      expect.objectContaining({
        key: 'accounts',
        label: 'Accounts',
        icon: 'icons/account_55.png',
      }),
      expect.objectContaining({
        key: 'transfers',
        label: 'Transfers',
        icon: 'icons/standingorder_55.png',
      }),
      expect.objectContaining({
        key: 'add',
        label: 'Add',
        icon: 'icons/category_55.png',
      }),
      expect.objectContaining({
        key: 'settings',
        label: 'Settings',
        icon: 'icons/settings_55.png',
      }),
    ]);
  });

  it('subscribes to hash changes and unsubscribes cleanly', () => {
    let hashChangeHandler: (() => void) | undefined;
    const target = {
      location: { hash: '#/accounts' },
      addEventListener: vi.fn((event: string, handler: () => void) => {
        if (event === 'hashchange') {
          hashChangeHandler = handler;
        }
      }),
      removeEventListener: vi.fn(),
    };

    const routeStore = createHashRouteStore(target);
    const observedRoutes: string[] = [];
    const unsubscribe = routeStore.subscribe((value) => {
      observedRoutes.push(value);
    });

    expect(observedRoutes.at(-1)).toBe('accounts');
    expect(target.addEventListener).toHaveBeenCalledWith('hashchange', expect.any(Function));

    target.location.hash = '#/settings';
    hashChangeHandler?.();
    expect(observedRoutes.at(-1)).toBe('settings');

    unsubscribe();
    expect(target.removeEventListener).toHaveBeenCalledWith('hashchange', hashChangeHandler);
  });

  it('settles on the last route after rapid consecutive hash changes', () => {
    let hashChangeHandler: (() => void) | undefined;
    const target = {
      location: { hash: '#/accounts' },
      addEventListener: vi.fn((_event: string, handler: () => void) => {
        hashChangeHandler = handler;
      }),
      removeEventListener: vi.fn(),
    };

    const routeStore = createHashRouteStore(target);
    const observedRoutes: string[] = [];
    const unsubscribe = routeStore.subscribe((value) => {
      observedRoutes.push(value);
    });

    target.location.hash = '#/transfers';
    hashChangeHandler?.();
    target.location.hash = '#/add';
    hashChangeHandler?.();
    target.location.hash = '#/settings';
    hashChangeHandler?.();

    expect(observedRoutes.at(-1)).toBe('settings');
    expect(observedRoutes).toEqual(['accounts', 'transfers', 'add', 'settings']);

    unsubscribe();
  });

  it('uses configured startup tab when hash is empty, root, or unknown while honoring explicit hashes', () => {
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => 'transfers',
      },
    });

    expect(resolveRouteFromHash('')).toBe('transfers');
    expect(resolveRouteFromHash('#')).toBe('transfers');
    expect(resolveRouteFromHash('#/')).toBe('transfers');
    expect(resolveRouteFromHash('#/unknown')).toBe('transfers');
    expect(resolveRouteFromHash('#/settings')).toBe('settings');
    expect(resolveRouteFromHash('#/accounts')).toBe('accounts');
    expect(resolveRouteFromHash('#/add?source=shortcut')).toBe('add');

    const store = createHashRouteStore(
      {
        location: { hash: '' },
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
      () => 'add',
    );
    let current = '';
    const unsubscribe = store.subscribe((route) => {
      current = route;
    });
    expect(current).toBe('add');
    unsubscribe();
  });
});
