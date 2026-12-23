import { describe, expect, it } from 'vitest';
import {
  createLastUsedAccountsStore,
  type LastUsedAccountsStorageAdapter,
} from './lastUsedAccountsStore';

const createMemoryStorage = (): LastUsedAccountsStorageAdapter & { raw(): string | null } => {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
    raw: () => data.get('conspectus.lastUsedAccounts') ?? null,
  };
};

describe('lastUsedAccountsStore', () => {
  it('isolates manual and receipt last-used accounts per context and preserves sibling slots', () => {
    const storage = createMemoryStorage();
    const store = createLastUsedAccountsStore({ storage });

    const ctxA = JSON.stringify(['acct-1', 'drive-1', 'item-1']);
    const ctxB = JSON.stringify(['acct-1', 'drive-1', 'item-2']);
    const ctxOtherUser = JSON.stringify(['acct-2', 'drive-1', 'item-1']);

    store.recordForContext(ctxA, { manualFromAccountId: 3, manualToAccountId: 4 });
    store.recordForContext(ctxA, { receiptSourceAccountId: 5 });
    store.recordForContext(ctxB, { manualFromAccountId: 8 });
    store.recordForContext(ctxOtherUser, { receiptSourceAccountId: 9 });

    expect(store.getForContext(ctxA)).toEqual({
      manualFromAccountId: 3,
      manualToAccountId: 4,
      receiptSourceAccountId: 5,
    });
    expect(store.getForContext(ctxB)).toEqual({
      manualFromAccountId: 8,
      manualToAccountId: null,
      receiptSourceAccountId: null,
    });
    expect(store.getForContext(ctxOtherUser)).toEqual({
      manualFromAccountId: null,
      manualToAccountId: null,
      receiptSourceAccountId: 9,
    });

    const reloaded = createLastUsedAccountsStore({ storage });
    expect(reloaded.getForContext(ctxA)).toEqual({
      manualFromAccountId: 3,
      manualToAccountId: 4,
      receiptSourceAccountId: 5,
    });

    reloaded.clearAll();
    expect(reloaded.getForContext(ctxA)).toEqual({
      manualFromAccountId: null,
      manualToAccountId: null,
      receiptSourceAccountId: null,
    });
    expect(storage.raw()).toBeNull();
  });

  it('ignores invalid persisted payloads and non-positive IDs', () => {
    const storage = createMemoryStorage();
    storage.setItem('conspectus.lastUsedAccounts', '{broken-json');

    const store = createLastUsedAccountsStore({ storage });
    expect(store.getForContext('ctx')).toEqual({
      manualFromAccountId: null,
      manualToAccountId: null,
      receiptSourceAccountId: null,
    });

    store.recordForContext('ctx', { manualFromAccountId: -1, manualToAccountId: 0 });
    expect(store.getForContext('ctx')).toEqual({
      manualFromAccountId: null,
      manualToAccountId: null,
      receiptSourceAccountId: null,
    });
    expect(storage.raw()).toBeNull();
  });
});
