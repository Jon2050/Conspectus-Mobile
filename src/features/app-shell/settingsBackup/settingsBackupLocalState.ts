// Remembers per Microsoft account what this installation last backed up. It never holds secrets.
import { isJsonObject, type JsonObject } from './settingsBackupDocument';

export interface SettingsBackupLocalState {
  /** The settings of the last confirmed backup or restore. */
  readonly base: JsonObject | null;
  /** What later uploads with an unknown outcome may have stored. */
  readonly attempt: JsonObject | null;
  /** The file that `base` and `attempt` refer to. */
  readonly backupId: string | null;
  readonly lastBackupAtIso: string | null;
  readonly restoreWasDeclined: boolean;
}

interface SettingsBackupLocalStateStore {
  read(accountId: string): SettingsBackupLocalState;
  has(accountId: string): boolean;
  update(accountId: string, patch: Partial<SettingsBackupLocalState>): void;
  clearAll(): void;
}

const STORAGE_KEY = 'conspectus.settingsBackup';
const STORAGE_VERSION = 1;

const resolveDefaultStorage = (): Storage | null => {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
};

export const createSettingsBackupLocalStateStore = (): SettingsBackupLocalStateStore => {
  const storage = resolveDefaultStorage();
  const readAccounts = (): JsonObject => {
    try {
      const value: unknown = JSON.parse(storage?.getItem(STORAGE_KEY) ?? 'null');
      return isJsonObject(value) &&
        value.version === STORAGE_VERSION &&
        isJsonObject(value.stateByAccountId)
        ? value.stateByAccountId
        : {};
    } catch {
      return {};
    }
  };

  const read = (accountId: string): SettingsBackupLocalState => {
    const stored = readAccounts()[accountId];
    const state = isJsonObject(stored) ? stored : {};
    return {
      base: isJsonObject(state.base) ? state.base : null,
      attempt: isJsonObject(state.attempt) ? state.attempt : null,
      backupId: typeof state.backupId === 'string' ? state.backupId : null,
      lastBackupAtIso: typeof state.lastBackupAtIso === 'string' ? state.lastBackupAtIso : null,
      restoreWasDeclined: state.restoreWasDeclined === true,
    };
  };

  return {
    read,
    has: (accountId) => Object.hasOwn(readAccounts(), accountId),
    update(accountId, patch): void {
      try {
        storage?.setItem(
          STORAGE_KEY,
          JSON.stringify({
            version: STORAGE_VERSION,
            stateByAccountId: {
              ...readAccounts(),
              [accountId]: { ...read(accountId), ...patch },
            },
          }),
        );
      } catch {
        // Without this record the next backup merges without a base and cannot delete anything.
      }
    },
    clearAll(): void {
      try {
        storage?.removeItem(STORAGE_KEY);
      } catch {
        // Unavailable storage holds no record.
      }
    },
  };
};
