// Defines the backup file format and reads it without discarding data this version does not know.
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };
export type JsonObject = { readonly [key: string]: JsonValue };

export const SETTINGS_BACKUP_PATH = '/Apps/Conspectus Mobile/settings.json';
export const SETTINGS_BACKUP_MAX_BYTES = 1024 * 1024;

const FORMAT = 'conspectus-mobile-settings';
// Additive changes never raise this. It only identifies the version that created the file.
const SCHEMA_VERSION = 1;

export interface SettingsBackupDocument {
  readonly [key: string]: JsonValue | undefined;
  readonly format: typeof FORMAT;
  readonly schemaVersion: number;
  /** Tells a new file from the one that this device backed up to before. */
  readonly backupId?: string;
  readonly sections: JsonObject;
}

export const isJsonObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Reads own properties only, so keys such as `__proto__` stay ordinary data. */
export const readField = (value: JsonObject | undefined, key: string): JsonValue | undefined =>
  value !== undefined && Object.hasOwn(value, key) ? value[key] : undefined;

export const createSettingsBackupDocument = (): SettingsBackupDocument => ({
  format: FORMAT,
  schemaVersion: SCHEMA_VERSION,
  backupId: crypto.randomUUID(),
  sections: {},
});

/** Null means the file is not a settings backup and must be left alone. */
export const parseSettingsBackup = (bytes: Uint8Array): SettingsBackupDocument | null => {
  try {
    const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    return isJsonObject(value) &&
      value.format === FORMAT &&
      typeof value.schemaVersion === 'number' &&
      isJsonObject(value.sections)
      ? (value as SettingsBackupDocument)
      : null;
  } catch {
    return null;
  }
};

export const serializeSettingsBackup = (document: SettingsBackupDocument): Uint8Array =>
  new TextEncoder().encode(`${JSON.stringify(document, null, 2)}\n`);
