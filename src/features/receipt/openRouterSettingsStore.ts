// Persists schema-versioned OpenRouter receipt settings separately for each Microsoft account.
import { notifySettingsChanged } from '@shared';

import type {
  StoredModelReasoning,
  StoredOpenRouterReceiptSettings,
} from './openRouterReceiptConfiguration';

const OPENROUTER_SETTINGS_STORAGE_KEY = 'conspectus.openRouterReceiptSettings';
const OPENROUTER_SETTINGS_SCHEMA_VERSION = 2;

export interface OpenRouterSettingsStorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface OpenRouterSettingsStore {
  read(accountId: string): StoredOpenRouterReceiptSettings | null;
  write(accountId: string, settings: StoredOpenRouterReceiptSettings): void;
  clear(accountId: string): void;
}

interface OpenRouterSettingsPayload {
  readonly version: typeof OPENROUTER_SETTINGS_SCHEMA_VERSION;
  readonly settingsByAccountId: Record<string, StoredOpenRouterReceiptSettings>;
}

interface CreateOpenRouterSettingsStoreOptions {
  readonly storage?: OpenRouterSettingsStorageAdapter | null;
  readonly storageKey?: string;
}

export class OpenRouterSettingsStorageError extends Error {
  constructor() {
    super('OpenRouter settings could not be stored on this device.');
    this.name = 'OpenRouterSettingsStorageError';
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isNullableNonEmptyString = (value: unknown): value is string | null =>
  value === null || (typeof value === 'string' && value.trim().length > 0);

const isStoredSettings = (value: unknown): value is StoredOpenRouterReceiptSettings =>
  isRecord(value) &&
  typeof value.apiKey === 'string' &&
  value.apiKey.trim().length > 0 &&
  isNullableNonEmptyString(value.visionModelId) &&
  isNullableNonEmptyString(value.transferModelId) &&
  (value.transferRulesOverride === null || typeof value.transferRulesOverride === 'string') &&
  (value.transcriptionModelId === undefined ||
    isNullableNonEmptyString(value.transcriptionModelId));

// Metadata is optional: legacy or damaged capabilities must not discard otherwise valid settings.
const readReasoning = (
  value: unknown,
  modelId: string | null,
): StoredModelReasoning | undefined => {
  if (
    !isRecord(value) ||
    value.modelId !== modelId ||
    typeof value.modelId !== 'string' ||
    !isRecord(value.capabilities)
  )
    return undefined;
  const capabilities = value.capabilities;
  const efforts = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'none'];
  if (
    typeof capabilities.mandatory !== 'boolean' ||
    (capabilities.supportedEfforts !== undefined &&
      (!Array.isArray(capabilities.supportedEfforts) ||
        capabilities.supportedEfforts.some((effort) => !efforts.includes(effort)))) ||
    (capabilities.defaultEnabled !== undefined &&
      typeof capabilities.defaultEnabled !== 'boolean') ||
    (capabilities.defaultEffort !== undefined && typeof capabilities.defaultEffort !== 'string')
  )
    return undefined;
  const selectedEffort =
    typeof value.selectedEffort === 'string' && efforts.includes(value.selectedEffort)
      ? (value.selectedEffort as NonNullable<StoredModelReasoning['selectedEffort']>)
      : undefined;
  return {
    modelId: value.modelId,
    capabilities: {
      mandatory: capabilities.mandatory,
      ...(Array.isArray(capabilities.supportedEfforts)
        ? {
            supportedEfforts: capabilities.supportedEfforts as NonNullable<
              StoredModelReasoning['capabilities']['supportedEfforts']
            >,
          }
        : {}),
      ...(typeof capabilities.defaultEnabled === 'boolean'
        ? { defaultEnabled: capabilities.defaultEnabled }
        : {}),
      ...(typeof capabilities.defaultEffort === 'string'
        ? { defaultEffort: capabilities.defaultEffort }
        : {}),
    },
    ...(selectedEffort ? { selectedEffort } : {}),
  };
};

/** Drops unusable reasoning metadata; null when the settings themselves are unusable. */
export const normalizeOpenRouterSettings = (
  settings: unknown,
): StoredOpenRouterReceiptSettings | null => {
  if (!isStoredSettings(settings)) return null;
  const base = { ...settings };
  delete base.visionReasoning;
  delete base.transferReasoning;
  const vision = readReasoning(settings.visionReasoning, settings.visionModelId);
  const transfer = readReasoning(settings.transferReasoning, settings.transferModelId);
  return {
    ...base,
    ...(vision ? { visionReasoning: vision } : {}),
    ...(transfer ? { transferReasoning: transfer } : {}),
  };
};

const parsePayload = (value: unknown): OpenRouterSettingsPayload | null => {
  if (
    !isRecord(value) ||
    (value.version !== 1 && value.version !== OPENROUTER_SETTINGS_SCHEMA_VERSION) ||
    !isRecord(value.settingsByAccountId)
  ) {
    return null;
  }

  const settingsByAccountId: Record<string, StoredOpenRouterReceiptSettings> = {};
  for (const [accountId, settings] of Object.entries(value.settingsByAccountId)) {
    // Schema 1 had no reasoning metadata.
    const normalized = normalizeOpenRouterSettings(
      value.version === 1 && isRecord(settings)
        ? { ...settings, visionReasoning: undefined, transferReasoning: undefined }
        : settings,
    );
    if (!accountId.trim() || normalized === null) {
      return null;
    }
    settingsByAccountId[accountId] = normalized;
  }

  return {
    version: OPENROUTER_SETTINGS_SCHEMA_VERSION,
    settingsByAccountId,
  };
};

const normalizeAccountId = (accountId: string): string => {
  const normalizedAccountId = accountId.trim();
  if (!normalizedAccountId) {
    throw new OpenRouterSettingsStorageError();
  }
  return normalizedAccountId;
};

const resolveDefaultStorage = (): OpenRouterSettingsStorageAdapter | null =>
  typeof window === 'undefined' ? null : window.localStorage;

export const createOpenRouterSettingsStore = (
  options: CreateOpenRouterSettingsStoreOptions = {},
): OpenRouterSettingsStore => {
  const storage = options.storage ?? resolveDefaultStorage();
  const storageKey = options.storageKey ?? OPENROUTER_SETTINGS_STORAGE_KEY;

  const readPayload = (): OpenRouterSettingsPayload | null => {
    if (storage === null) {
      return null;
    }

    try {
      const rawValue = storage.getItem(storageKey);
      return rawValue === null ? null : parsePayload(JSON.parse(rawValue));
    } catch {
      return null;
    }
  };

  const persist = (settingsByAccountId: Record<string, StoredOpenRouterReceiptSettings>): void => {
    if (storage === null) {
      throw new OpenRouterSettingsStorageError();
    }

    try {
      if (Object.keys(settingsByAccountId).length === 0) {
        storage.removeItem(storageKey);
      } else {
        storage.setItem(
          storageKey,
          JSON.stringify({
            version: OPENROUTER_SETTINGS_SCHEMA_VERSION,
            settingsByAccountId,
          } satisfies OpenRouterSettingsPayload),
        );
      }
    } catch {
      throw new OpenRouterSettingsStorageError();
    }
    notifySettingsChanged();
  };

  return {
    read(accountId): StoredOpenRouterReceiptSettings | null {
      const normalizedAccountId = normalizeAccountId(accountId);
      return readPayload()?.settingsByAccountId[normalizedAccountId] ?? null;
    },

    write(accountId, settings): void {
      const normalizedAccountId = normalizeAccountId(accountId);
      if (!isStoredSettings(settings)) {
        throw new OpenRouterSettingsStorageError();
      }

      const settingsByAccountId = { ...(readPayload()?.settingsByAccountId ?? {}) };
      settingsByAccountId[normalizedAccountId] = settings;
      persist(settingsByAccountId);
    },

    clear(accountId): void {
      const normalizedAccountId = normalizeAccountId(accountId);
      const payload = readPayload();
      if (payload === null || payload.settingsByAccountId[normalizedAccountId] === undefined) {
        return;
      }

      const settingsByAccountId = { ...payload.settingsByAccountId };
      delete settingsByAccountId[normalizedAccountId];
      persist(settingsByAccountId);
    },
  };
};

export const openRouterSettingsStore = createOpenRouterSettingsStore();
