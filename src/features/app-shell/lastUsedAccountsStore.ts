// Persists last committed manual and receipt account IDs per Microsoft account and OneDrive DB binding.
import { writable, type Readable } from 'svelte/store';
import { notifySettingsChanged } from '@shared';

export interface LastUsedAccountsEntry {
  readonly manualFromAccountId: number | null;
  readonly manualToAccountId: number | null;
  readonly receiptSourceAccountId: number | null;
}

export type LastUsedAccountsUpdate = Partial<LastUsedAccountsEntry>;

export interface LastUsedAccountsStorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface LastUsedAccountsStore extends Readable<
  Readonly<Record<string, LastUsedAccountsEntry>>
> {
  getForContext(contextKey: string | null): LastUsedAccountsEntry;
  recordForContext(contextKey: string | null, patch: LastUsedAccountsUpdate): void;
  clearAll(): void;
}

const STORAGE_KEY = 'conspectus.lastUsedAccounts';
const SCHEMA_VERSION = 1;

interface PersistedLastUsedAccountsPayload {
  readonly version: typeof SCHEMA_VERSION;
  readonly entriesByContext: Record<string, LastUsedAccountsEntry>;
}

const EMPTY_ENTRY: LastUsedAccountsEntry = Object.freeze({
  manualFromAccountId: null,
  manualToAccountId: null,
  receiptSourceAccountId: null,
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const toNullablePositiveId = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;

export const normalizeLastUsedAccountsEntry = (value: unknown): LastUsedAccountsEntry | null => {
  if (!isRecord(value)) {
    return null;
  }

  const entry: LastUsedAccountsEntry = {
    manualFromAccountId: toNullablePositiveId(value.manualFromAccountId),
    manualToAccountId: toNullablePositiveId(value.manualToAccountId),
    receiptSourceAccountId: toNullablePositiveId(value.receiptSourceAccountId),
  };

  if (
    entry.manualFromAccountId === null &&
    entry.manualToAccountId === null &&
    entry.receiptSourceAccountId === null
  ) {
    return null;
  }

  return Object.freeze(entry);
};

const readStoredEntries = (
  storage: LastUsedAccountsStorageAdapter | null,
  storageKey: string,
): Record<string, LastUsedAccountsEntry> => {
  if (storage === null) {
    return {};
  }

  try {
    const raw = storage.getItem(storageKey);
    if (raw === null) {
      return {};
    }

    const parsed: unknown = JSON.parse(raw);
    if (
      !isRecord(parsed) ||
      parsed.version !== SCHEMA_VERSION ||
      !isRecord(parsed.entriesByContext)
    ) {
      return {};
    }

    const result: Record<string, LastUsedAccountsEntry> = {};
    for (const [contextKey, candidate] of Object.entries(parsed.entriesByContext)) {
      if (contextKey.trim().length === 0) {
        continue;
      }
      const normalized = normalizeLastUsedAccountsEntry(candidate);
      if (normalized !== null) {
        result[contextKey] = normalized;
      }
    }
    return result;
  } catch {
    return {};
  }
};

const resolveDefaultStorage = (): LastUsedAccountsStorageAdapter | null => {
  if (typeof window === 'undefined') {
    return null;
  }

  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

export const createLastUsedAccountsStore = (options?: {
  readonly storage?: LastUsedAccountsStorageAdapter | null;
  readonly storageKey?: string;
}): LastUsedAccountsStore => {
  const storageKey = options?.storageKey ?? STORAGE_KEY;
  const storage = options?.storage === undefined ? resolveDefaultStorage() : options.storage;
  let entriesByContext = readStoredEntries(storage, storageKey);
  const { subscribe, set } = writable<Readonly<Record<string, LastUsedAccountsEntry>>>(
    Object.freeze({ ...entriesByContext }),
  );

  const persist = (): void => {
    if (storage === null) {
      return;
    }

    try {
      if (Object.keys(entriesByContext).length === 0) {
        storage.removeItem(storageKey);
      } else {
        storage.setItem(
          storageKey,
          JSON.stringify({
            version: SCHEMA_VERSION,
            entriesByContext,
          } satisfies PersistedLastUsedAccountsPayload),
        );
      }
      notifySettingsChanged();
    } catch {
      // Storage failures must never interrupt a committed transfer save.
    }
  };

  return {
    subscribe,

    getForContext(contextKey: string | null): LastUsedAccountsEntry {
      if (contextKey === null || contextKey.trim().length === 0) {
        return EMPTY_ENTRY;
      }

      return entriesByContext[contextKey] ?? EMPTY_ENTRY;
    },

    recordForContext(contextKey: string | null, patch: LastUsedAccountsUpdate): void {
      if (contextKey === null || contextKey.trim().length === 0) {
        return;
      }

      const previous = entriesByContext[contextKey] ?? EMPTY_ENTRY;
      const nextEntry = normalizeLastUsedAccountsEntry({
        manualFromAccountId:
          patch.manualFromAccountId !== undefined
            ? patch.manualFromAccountId
            : previous.manualFromAccountId,
        manualToAccountId:
          patch.manualToAccountId !== undefined
            ? patch.manualToAccountId
            : previous.manualToAccountId,
        receiptSourceAccountId:
          patch.receiptSourceAccountId !== undefined
            ? patch.receiptSourceAccountId
            : previous.receiptSourceAccountId,
      });

      const nextEntries = { ...entriesByContext };
      if (nextEntry === null) {
        delete nextEntries[contextKey];
      } else {
        nextEntries[contextKey] = nextEntry;
      }

      entriesByContext = nextEntries;
      persist();
      set(Object.freeze({ ...entriesByContext }));
    },

    clearAll(): void {
      entriesByContext = {};
      persist();
      set(Object.freeze({}));
    },
  };
};

export const appLastUsedAccountsStore = createLastUsedAccountsStore();
