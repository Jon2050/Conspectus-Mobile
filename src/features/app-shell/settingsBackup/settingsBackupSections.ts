// Registers every backed-up setting. A new setting needs one entry here and `notifySettingsChanged`.
import { get } from 'svelte/store';
import {
  appSelectedDriveItemBindingStore,
  createSelectedDriveItemBindingStore,
  isDriveItemBinding,
} from '@shared';
import {
  normalizeOpenRouterSettings,
  openRouterSettingsStore,
  type StoredOpenRouterReceiptSettings,
} from '../../receipt';
import { toDatabaseContextKey } from '../databaseSession';
import {
  appLastUsedAccountsStore,
  createLastUsedAccountsStore,
  normalizeLastUsedAccountsEntry,
} from '../lastUsedAccountsStore';
import {
  appManualTransferTemplateStore,
  createManualTransferTemplateStore,
  normalizeManualTransferTemplate,
  type ManualTransferTemplate,
} from '../manualTransferTemplateStore';
import {
  DEFAULT_TRANSFERS_SORT_ORDER,
  isTransfersSortOrder,
  readTransfersSortOrder,
  saveTransfersSortOrder,
} from '../routes/transfersSortOrder';
import {
  DEFAULT_TRANSFERS_SUMMARY_PREFERENCES,
  readTransfersSummaryPreferences,
  saveTransfersSummaryPreferences,
} from '../routes/transfersSummaryPreferences';
import {
  DEFAULT_STARTUP_TAB,
  isStartupTabRouteKey,
  readStartupTabPreference,
  saveStartupTabPreference,
} from '../startupTabPreference';
import { isJsonObject, type JsonObject } from './settingsBackupDocument';
import { isSameJson, type MergeRules } from './settingsBackupMerge';

export interface SettingsBackupSection extends MergeRules {
  /** Name in the backup file. It must never change. */
  readonly id: string;
  /** Settings of the signed-in account mark an installation as set up; display options do not. */
  readonly belongsToAccount: boolean;
  /** Fields that the local record of the last backup holds only as a fingerprint. */
  readonly secretFields?: readonly string[];
  /** Reads browser storage, because the in-memory stores can lag behind another tab. */
  read(accountId: string): JsonObject | undefined;
  /** Returns the parts of a stored section that are valid here; undefined if it is unusable. */
  normalize(value: JsonObject): JsonObject | undefined;
  apply(accountId: string, value: JsonObject): void;
  /** Only for sections that the user can delete as a whole. */
  remove?(accountId: string): void;
}

/** Removes `undefined` and maps typed settings to plain file data. */
const toJson = (value: unknown): JsonObject => JSON.parse(JSON.stringify(value)) as JsonObject;

// The file belongs to one Microsoft account, so its keys name only the database, not the account.
const mapToPortableKeys = <T>(
  accountId: string,
  valuesByContext: Readonly<Record<string, T>>,
): Record<string, T> =>
  Object.fromEntries(
    Object.entries(valuesByContext).flatMap(([contextKey, value]) => {
      const [contextAccountId, ...databaseIds] = parseKey(contextKey);
      return contextAccountId === accountId && databaseIds.length === 2
        ? [[JSON.stringify(databaseIds), value]]
        : [];
    }),
  );

const parseKey = (key: string): readonly string[] => {
  try {
    const value: unknown = JSON.parse(key);
    return Array.isArray(value) && value.every((part) => typeof part === 'string') ? value : [];
  } catch {
    return [];
  }
};

const toContextKey = (accountId: string, portableKey: string): string => {
  const [driveId = '', itemId = ''] = parseKey(portableKey);
  return toDatabaseContextKey(accountId, { driveId, itemId });
};

/** Skips single unusable entries so that they cannot hide the valid ones. */
const normalizeByDatabase = (
  value: JsonObject,
  normalizeEntry: (entry: unknown) => unknown,
): JsonObject =>
  isJsonObject(value.byDatabase)
    ? toJson({
        byDatabase: Object.fromEntries(
          Object.entries(value.byDatabase)
            .filter(([key]) => parseKey(key).length === 2)
            .map(([key, entry]) => [key, normalizeEntry(entry)]),
        ),
      })
    : {};

const toPortableOpenRouterSettings = (settings: StoredOpenRouterReceiptSettings): JsonObject => {
  const toModel = (id: string | null, reasoning: unknown) =>
    id === null ? undefined : { id, reasoning };
  return toJson({
    apiKey: settings.apiKey,
    receiptModel: toModel(settings.visionModelId, settings.visionReasoning),
    transferModel: toModel(settings.transferModelId, settings.transferReasoning),
    transcriptionModelId: settings.transcriptionModelId ?? undefined,
    transferRulesOverride: settings.transferRulesOverride ?? undefined,
  });
};

const fromPortableOpenRouterSettings = (
  value: JsonObject,
): StoredOpenRouterReceiptSettings | null => {
  const toText = (text: unknown): string | null =>
    typeof text === 'string' && text.trim().length > 0 ? text : null;
  const receiptModel = isJsonObject(value.receiptModel) ? value.receiptModel : {};
  const transferModel = isJsonObject(value.transferModel) ? value.transferModel : {};
  return normalizeOpenRouterSettings({
    apiKey: value.apiKey,
    visionModelId: toText(receiptModel.id),
    visionReasoning: receiptModel.reasoning,
    transferModelId: toText(transferModel.id),
    transferReasoning: transferModel.reasoning,
    transcriptionModelId: toText(value.transcriptionModelId),
    transferRulesOverride:
      typeof value.transferRulesOverride === 'string' ? value.transferRulesOverride : null,
  });
};

const startupSection: SettingsBackupSection = {
  id: 'startup',
  belongsToAccount: false,
  defaults: { tab: DEFAULT_STARTUP_TAB },
  read: () => ({ tab: readStartupTabPreference() }),
  normalize: ({ tab }) => (isStartupTabRouteKey(tab) ? { tab } : {}),
  apply: (_accountId, { tab }) => {
    if (isStartupTabRouteKey(tab)) saveStartupTabPreference(tab);
  },
};

const transferListSection: SettingsBackupSection = {
  id: 'transferList',
  belongsToAccount: false,
  defaults: { sortOrder: DEFAULT_TRANSFERS_SORT_ORDER },
  read: () => ({ sortOrder: readTransfersSortOrder() }),
  normalize: ({ sortOrder }) => (isTransfersSortOrder(sortOrder) ? { sortOrder } : {}),
  apply: (_accountId, { sortOrder }) => {
    if (isTransfersSortOrder(sortOrder)) saveTransfersSortOrder(sortOrder);
  },
};

const monthlySummarySection: SettingsBackupSection = {
  id: 'monthlySummary',
  belongsToAccount: false,
  defaults: { ...DEFAULT_TRANSFERS_SUMMARY_PREFERENCES },
  read: () => ({ ...readTransfersSummaryPreferences() }),
  normalize: (value) =>
    Object.fromEntries(
      Object.keys(DEFAULT_TRANSFERS_SUMMARY_PREFERENCES)
        .map((key) => [key, value[key]] as const)
        .filter((field): field is readonly [string, boolean] => typeof field[1] === 'boolean'),
    ),
  apply: (_accountId, value) =>
    saveTransfersSummaryPreferences({ ...readTransfersSummaryPreferences(), ...value }),
};

const transferTemplatesSection: SettingsBackupSection = {
  id: 'transferTemplates',
  belongsToAccount: true,
  read: (accountId) =>
    toJson({
      byDatabase: mapToPortableKeys(accountId, get(createManualTransferTemplateStore())),
    }),
  normalize: (value) =>
    normalizeByDatabase(value, (templates) =>
      Array.isArray(templates)
        ? templates.map(normalizeManualTransferTemplate).filter((template) => template !== null)
        : undefined,
    ),
  apply: (accountId, { byDatabase }) => {
    for (const [key, value] of Object.entries(byDatabase ?? {})) {
      const contextKey = toContextKey(accountId, key);
      const templates = value as unknown as readonly ManualTransferTemplate[];
      const stored = get(createManualTransferTemplateStore())[contextKey] ?? [];
      stored
        .filter(({ id }) => templates.every((template) => template.id !== id))
        .forEach(({ id }) => appManualTransferTemplateStore.remove(contextKey, id));
      templates.forEach((template) => appManualTransferTemplateStore.save(contextKey, template));
    }
  },
};

const lastUsedAccountsSection: SettingsBackupSection = {
  id: 'lastUsedAccounts',
  belongsToAccount: true,
  read: (accountId) =>
    normalizeByDatabase(
      toJson({ byDatabase: mapToPortableKeys(accountId, get(createLastUsedAccountsStore())) }),
      normalizePortableLastUsedAccounts,
    ),
  normalize: (value) => normalizeByDatabase(value, normalizePortableLastUsedAccounts),
  apply: (accountId, { byDatabase }) => {
    for (const [key, entry] of Object.entries(byDatabase ?? {})) {
      appLastUsedAccountsStore.recordForContext(toContextKey(accountId, key), {
        ...(entry as JsonObject),
      });
    }
  },
};

/** Never-used roles are left out, so they cannot compete with a backed-up value. */
const normalizePortableLastUsedAccounts = (value: unknown): unknown => {
  const entry = normalizeLastUsedAccountsEntry(value);
  return entry === null
    ? undefined
    : Object.fromEntries(Object.entries(entry).filter(([, accountId]) => accountId !== null));
};

const openRouterSection: SettingsBackupSection = {
  id: 'openRouter',
  belongsToAccount: true,
  // Reasoning levels are only valid for the model they were chosen for.
  atomicFields: { receiptModel: ['id'], transferModel: ['id'] },
  identityField: 'apiKey',
  secretFields: ['apiKey'],
  read: (accountId) => {
    const settings = openRouterSettingsStore.read(accountId);
    return settings === null ? undefined : toPortableOpenRouterSettings(settings);
  },
  normalize: (value) => {
    const settings = fromPortableOpenRouterSettings(value);
    return settings === null ? undefined : toPortableOpenRouterSettings(settings);
  },
  apply: (accountId, value) => {
    const settings = fromPortableOpenRouterSettings(value);
    if (settings !== null) openRouterSettingsStore.write(accountId, settings);
  },
  remove: (accountId) => openRouterSettingsStore.clear(accountId),
};

const databaseSection: SettingsBackupSection = {
  id: 'database',
  belongsToAccount: true,
  atomicFields: { binding: ['driveId', 'itemId'] },
  read: (accountId) => {
    const binding = get(
      createSelectedDriveItemBindingStore(null, { initialActiveAccountId: accountId }),
    );
    return binding === null ? undefined : toJson({ binding });
  },
  normalize: ({ binding }) => {
    if (!isDriveItemBinding(binding)) return undefined;
    const { driveId, itemId, name, parentPath } = binding;
    return { binding: { driveId, itemId, name, parentPath } };
  },
  apply: (_accountId, { binding }) => {
    // Setting the same database again would needlessly reopen it.
    const selected = get(appSelectedDriveItemBindingStore);
    if (
      isDriveItemBinding(binding) &&
      (selected === null || !isSameJson(toJson(selected), binding))
    ) {
      appSelectedDriveItemBindingStore.setBinding(binding);
    }
  },
};

/** The database comes last: selecting it starts loading, which needs the other settings in place. */
export const SETTINGS_BACKUP_SECTIONS: readonly SettingsBackupSection[] = [
  startupSection,
  transferListSection,
  monthlySummarySection,
  transferTemplatesSection,
  lastUsedAccountsSection,
  openRouterSection,
  databaseSection,
];
