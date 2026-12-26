// Persists user-defined manual transfer templates per Microsoft account and OneDrive DB binding.
import { writable, type Readable } from 'svelte/store';
import { notifySettingsChanged } from '@shared';
import type { AddTransferPrefill } from '../transfers/addTransferPrefill';

export interface ManualTransferTemplate extends AddTransferPrefill {
  readonly id: string;
}

export interface ManualTransferTemplateStorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface ManualTransferTemplateStore extends Readable<
  Readonly<Record<string, readonly ManualTransferTemplate[]>>
> {
  /** Creates a template, or replaces the one with the same ID in place. False if not persisted. */
  save(contextKey: string, template: ManualTransferTemplate): boolean;
  remove(contextKey: string, templateId: string): boolean;
  clearAll(): void;
}

const STORAGE_KEY = 'conspectus.manualTransferTemplates';
const SCHEMA_VERSION = 1;
const MAX_CATEGORIES = 3;

type TemplatesByContext = Readonly<Record<string, readonly ManualTransferTemplate[]>>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isPositiveInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

const toNullablePositiveInteger = (value: unknown): number | null =>
  isPositiveInteger(value) ? value : null;

export const normalizeManualTransferTemplate = (value: unknown): ManualTransferTemplate | null => {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    value.id.length === 0 ||
    typeof value.name !== 'string' ||
    value.name.trim().length === 0
  ) {
    return null;
  }

  return Object.freeze({
    id: value.id,
    name: value.name.trim(),
    buyplace: typeof value.buyplace === 'string' ? value.buyplace.trim() : '',
    amountCents: toNullablePositiveInteger(value.amountCents),
    fromAccountId: toNullablePositiveInteger(value.fromAccountId),
    toAccountId: toNullablePositiveInteger(value.toAccountId),
    categoryIds: Object.freeze(
      (Array.isArray(value.categoryIds) ? value.categoryIds : [])
        .filter(isPositiveInteger)
        .slice(0, MAX_CATEGORIES),
    ),
  });
};

const readStoredTemplates = (
  storage: ManualTransferTemplateStorageAdapter | null,
): TemplatesByContext => {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(STORAGE_KEY) ?? 'null');
    if (
      !isRecord(parsed) ||
      parsed.version !== SCHEMA_VERSION ||
      !isRecord(parsed.templatesByContext)
    ) {
      return {};
    }

    return Object.fromEntries(
      Object.entries(parsed.templatesByContext).map(([contextKey, templates]) => [
        contextKey,
        (Array.isArray(templates) ? templates : [])
          .map(normalizeManualTransferTemplate)
          .filter((template) => template !== null),
      ]),
    );
  } catch {
    return {};
  }
};

const resolveDefaultStorage = (): ManualTransferTemplateStorageAdapter | null => {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
};

export const createManualTransferTemplateStore = (
  storage: ManualTransferTemplateStorageAdapter | null = resolveDefaultStorage(),
): ManualTransferTemplateStore => {
  let templatesByContext = readStoredTemplates(storage);
  const { subscribe, set } = writable<TemplatesByContext>(templatesByContext);

  const update = (
    contextKey: string,
    change: (templates: readonly ManualTransferTemplate[]) => readonly ManualTransferTemplate[],
  ): boolean => {
    // Start from storage so another open tab's templates are not overwritten.
    const stored = readStoredTemplates(storage);
    const templates = change(stored[contextKey] ?? []);
    const next = { ...stored, [contextKey]: templates };
    if (templates.length === 0) delete next[contextKey];
    try {
      if (storage === null) return false;
      storage.setItem(
        STORAGE_KEY,
        JSON.stringify({ version: SCHEMA_VERSION, templatesByContext: next }),
      );
    } catch {
      return false;
    }
    templatesByContext = next;
    set(templatesByContext);
    notifySettingsChanged();
    return true;
  };

  return {
    subscribe,

    save(contextKey, template): boolean {
      const normalized = normalizeManualTransferTemplate(template);
      if (normalized === null) return false;
      return update(contextKey, (templates) =>
        templates.some((candidate) => candidate.id === normalized.id)
          ? templates.map((candidate) => (candidate.id === normalized.id ? normalized : candidate))
          : [...templates, normalized],
      );
    },

    remove(contextKey, templateId): boolean {
      return update(contextKey, (templates) =>
        templates.filter((template) => template.id !== templateId),
      );
    },

    clearAll(): void {
      templatesByContext = {};
      try {
        storage?.removeItem(STORAGE_KEY);
      } catch {
        // The in-memory reset still applies when browser storage is unavailable.
      }
      set(templatesByContext);
    },
  };
};

export const appManualTransferTemplateStore = createManualTransferTemplateStore();
