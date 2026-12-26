// Backs up settings to the user's OneDrive in the background and restores them on request.
import { writable, type Readable } from 'svelte/store';
import type { GraphClient } from '@graph';
import { computeSha256Hex, onSettingsChanged } from '@shared';
import { resolveAppAuthClient } from '../authClientResolver';
import { appDatabaseSession } from '../databaseSession';
import { resolveAppGraphClient } from '../graphClientResolver';
import { resolveAppStartupIsOnline } from '../startupNetworkStateResolver';
import {
  createSettingsBackupDocument,
  isJsonObject,
  parseSettingsBackup,
  readField,
  serializeSettingsBackup,
  SETTINGS_BACKUP_MAX_BYTES,
  SETTINGS_BACKUP_PATH,
  type JsonObject,
  type JsonValue,
  type SettingsBackupDocument,
} from './settingsBackupDocument';
import {
  createSettingsBackupLocalStateStore,
  type SettingsBackupLocalState,
} from './settingsBackupLocalState';
import {
  combineAttempts,
  isRestored,
  isSameJson,
  mergeForBackup,
  mergeForRestore,
  selectShared,
} from './settingsBackupMerge';
import { SETTINGS_BACKUP_SECTIONS } from './settingsBackupSections';

export type SettingsBackupFailure =
  | 'offline'
  | 'auth'
  | 'connection'
  | 'storage_full'
  | 'busy'
  | 'no_backup'
  | 'file_unreadable'
  | 'section_unreadable'
  | 'restore_incomplete'
  | 'unexpected';

export interface SettingsBackupState {
  readonly operation: 'idle' | 'backing_up' | 'restoring';
  readonly lastBackupAtIso: string | null;
  readonly failure: SettingsBackupFailure | null;
  readonly restoreIsOffered: boolean;
  /** Increases after a restore so that open views read the restored settings. */
  readonly restoreRevision: number;
}

export interface SettingsBackupController extends Readable<SettingsBackupState> {
  activateAccount(accountId: string | null): void;
  /** Catches up on a missed backup or restore offer without reporting to the caller. */
  retry(): void;
  backUpNow(): Promise<void>;
  /** Resolves to true when the settings of the backup are in use. */
  restore(): Promise<boolean>;
  declineRestore(): void;
  /** Forgets the last backup without touching the file in OneDrive. */
  clearLocalState(): void;
  dispose(): void;
}

interface SettingsBackupControllerOptions {
  readonly graph: () => Pick<GraphClient, 'readFileByPath' | 'writeFileByPath'>;
  readonly getAccountId: () => string | null;
  readonly isOnline: () => boolean;
  readonly isWriteInProgress: () => boolean;
}

interface Run {
  readonly accountId: string;
  readonly signal: AbortSignal;
}

interface RemoteBackup {
  readonly eTag: string;
  readonly lastModifiedDateTime: string;
  readonly document: SettingsBackupDocument;
}

export const SETTINGS_BACKUP_DEBOUNCE_MS = 3_000;
const MAX_ATTEMPTS = 4;

class SettingsBackupError extends Error {
  constructor(readonly failure: SettingsBackupFailure) {
    super('The settings backup could not be completed.');
  }
}

const getErrorCode = (error: unknown): unknown =>
  typeof error === 'object' && error !== null && 'code' in error ? error.code : null;

const getErrorStatus = (error: unknown): number =>
  typeof error === 'object' &&
  error !== null &&
  'status' in error &&
  typeof error.status === 'number'
    ? error.status
    : 0;

const isStorageFull = (error: unknown): boolean => getErrorStatus(error) === 507;

const isOutdated = (error: unknown): boolean =>
  ['conflict', 'not_found'].includes(String(getErrorCode(error)));

/** Only these answers prove that OneDrive did not store the upload. */
const isRejected = (error: unknown): boolean => {
  const status = getErrorStatus(error);
  return isOutdated(error) || isStorageFull(error) || (status >= 400 && status < 500);
};

const getRetryDelayMs = (error: unknown): number =>
  typeof error === 'object' &&
  error !== null &&
  'retryAfterMs' in error &&
  typeof error.retryAfterMs === 'number'
    ? error.retryAfterMs
    : 0;

// Only fixed categories leave this module; provider errors could quote request data.
const toFailure = (error: unknown): SettingsBackupFailure => {
  if (error instanceof SettingsBackupError) return error.failure;
  if (isStorageFull(error)) return 'storage_full';
  switch (getErrorCode(error)) {
    case 'unauthorized':
      return 'auth';
    case 'network_error':
    case 'conflict':
      return 'connection';
    default:
      return 'unexpected';
  }
};

const readLocalSettings = (accountId: string): JsonObject =>
  toSections((section) => section.read(accountId));

const readKnownSettings = (document: SettingsBackupDocument): JsonObject =>
  toSections(({ id, normalize }) => {
    const value = readField(document.sections, id);
    return isJsonObject(value) ? normalize(value) : undefined;
  });

/** Such a section is kept in the file, but this version can neither restore nor extend it. */
const hasUnreadableSection = (document: SettingsBackupDocument): boolean =>
  SETTINGS_BACKUP_SECTIONS.some(({ id, normalize }) => {
    const value = readField(document.sections, id);
    return isJsonObject(value) ? normalize(value) === undefined : value !== undefined;
  });

const toSections = (
  read: (section: (typeof SETTINGS_BACKUP_SECTIONS)[number]) => JsonValue | undefined,
): JsonObject =>
  Object.fromEntries(
    SETTINGS_BACKUP_SECTIONS.flatMap((section) => {
      const value = read(section);
      return value === undefined ? [] : [[section.id, value]];
    }),
  );

const hasContent = (value: JsonValue | undefined): boolean =>
  typeof value === 'object' && value !== null
    ? Object.values(value).some(hasContent)
    : value !== undefined;

const hasAccountSettings = (settings: JsonObject): boolean =>
  SETTINGS_BACKUP_SECTIONS.some(
    ({ id, belongsToAccount }) => belongsToAccount && hasContent(settings[id]),
  );

const mapSecrets = (
  settings: JsonObject,
  map: (value: JsonValue, sectionId: string, field: string) => JsonValue | undefined,
): JsonObject => {
  const mapped: Record<string, JsonValue> = { ...settings };
  for (const { id, secretFields = [] } of SETTINGS_BACKUP_SECTIONS) {
    const section = settings[id];
    if (!isJsonObject(section)) continue;
    mapped[id] = Object.fromEntries(
      Object.entries(section).flatMap(([field, value]) => {
        const next = secretFields.includes(field) ? map(value, id, field) : value;
        return next === undefined ? [] : [[field, next]];
      }),
    );
  }
  return mapped;
};

/** Replaces secrets by hashes: enough to detect a change, useless to anyone reading them. */
const toFingerprint = async (settings: JsonObject): Promise<JsonObject> => {
  const hashes = new Map<JsonValue, string | undefined>();
  mapSecrets(settings, (value) => {
    hashes.set(value, undefined);
    return value;
  });
  for (const value of hashes.keys()) {
    hashes.set(value, await computeSha256Hex(new TextEncoder().encode(JSON.stringify(value))));
  }
  return mapSecrets(settings, (value) => hashes.get(value));
};

/** Undoes the fingerprint of unchanged secrets, so that they compare as equal in the merge. */
const revealUnchanged = (
  base: JsonObject,
  settings: JsonObject,
  fingerprint: JsonObject,
): JsonObject =>
  mapSecrets(base, (hash, id, field) => {
    const current = readField(fingerprint[id] as JsonObject | undefined, field);
    return current === hash ? readField(settings[id] as JsonObject, field) : hash;
  });

/** The recorded states to compare with, or none if the file is not the one they refer to. */
const selectComparison = (
  { base, attempt, backupId }: SettingsBackupLocalState,
  document: SettingsBackupDocument,
  local: JsonObject,
  fingerprint: JsonObject,
): { readonly base: JsonObject; readonly attempt: JsonObject } => {
  if (backupId !== (document.backupId ?? null)) return { base: {}, attempt: {} };
  const reveal = (settings: JsonObject) => revealUnchanged(settings, local, fingerprint);
  const revealedBase = reveal(base ?? {});
  return { base: revealedBase, attempt: attempt === null ? revealedBase : reveal(attempt) };
};

export const createSettingsBackupController = (
  options: SettingsBackupControllerOptions,
): SettingsBackupController => {
  const localState = createSettingsBackupLocalStateStore();
  let state: SettingsBackupState = {
    operation: 'idle',
    lastBackupAtIso: null,
    failure: null,
    restoreIsOffered: false,
    restoreRevision: 0,
  };
  const { subscribe, set } = writable(state);
  let accountId: string | null = null;
  let abort = new AbortController();
  let queue: Promise<unknown> = Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let retryNotBefore = 0;
  let offerWasChecked = false;

  const publish = (patch: Partial<SettingsBackupState>): void => {
    state = { ...state, ...patch };
    set(state);
  };

  const isCurrent = (run: Run): boolean =>
    !run.signal.aborted && options.getAccountId() === run.accountId;

  // Checked after every wait and directly before a request leaves with this account's settings.
  const assertCurrent = (run: Run): void => {
    if (!isCurrent(run)) throw new Error('The settings backup was superseded.');
  };

  const cancelRuns = (): void => {
    clearTimeout(timer);
    abort.abort();
    abort = new AbortController();
    queue = Promise.resolve();
    retryNotBefore = 0;
    offerWasChecked = false;
    publish({
      operation: 'idle',
      lastBackupAtIso: accountId === null ? null : localState.read(accountId).lastBackupAtIso,
      failure: null,
      restoreIsOffered: false,
    });
  };

  /** Runs one task at a time and turns every failure into state. True when the task succeeded. */
  const enqueue = (task: (run: Run) => Promise<void>): Promise<boolean> => {
    if (accountId === null) return Promise.resolve(false);
    const run: Run = { accountId, signal: abort.signal };
    const result = queue.then(async () => {
      if (!isCurrent(run)) return false;
      try {
        await task(run);
        return isCurrent(run);
      } catch (error) {
        if (isCurrent(run)) {
          publish({ failure: toFailure(error) });
          retryNotBefore = Date.now() + getRetryDelayMs(error);
        }
        return false;
      } finally {
        if (!run.signal.aborted) publish({ operation: 'idle' });
      }
    });
    queue = result;
    return result;
  };

  const readRemote = async (run: Run): Promise<RemoteBackup | null> => {
    if (!options.isOnline()) throw new SettingsBackupError('offline');
    const file = await options
      .graph()
      .readFileByPath(SETTINGS_BACKUP_PATH, SETTINGS_BACKUP_MAX_BYTES, run.signal);
    assertCurrent(run);
    if (file === null) return null;
    const document = file.bytes === null ? null : parseSettingsBackup(file.bytes);
    if (document === null) throw new SettingsBackupError('file_unreadable');
    return { ...file, document };
  };

  /** Records progress only while the record exists, because a reset in another tab removes it. */
  const updateRecord = (run: Run, patch: Partial<SettingsBackupLocalState>): void => {
    if (!localState.has(run.accountId)) throw new Error('The local settings were reset.');
    localState.update(run.accountId, patch);
  };

  const backUp = async (run: Run, isRequested: boolean): Promise<void> => {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      const local = readLocalSettings(run.accountId);
      const fingerprint = await toFingerprint(local);
      assertCurrent(run);
      const record = localState.read(run.accountId);
      const { base, attempt: unclear } = record;
      if (!isRequested && unclear === null && isSameJson(base ?? undefined, fingerprint)) {
        if (state.failure !== 'section_unreadable') publish({ failure: null });
        return;
      }
      localState.update(run.accountId, record);

      publish({ operation: 'backing_up' });
      const remote = await readRemote(run);
      const stored = remote?.document ?? createSettingsBackupDocument();
      const known = readKnownSettings(stored);
      const compare = selectComparison(record, stored, local, fingerprint);

      const sections = new Map(Object.entries(stored.sections));
      for (const section of SETTINGS_BACKUP_SECTIONS) {
        const { id } = section;
        const value = mergeForBackup(
          {
            base: readField(compare.base, id),
            attempt: readField(compare.attempt, id),
            local: readField(local, id),
            remote: sections.get(id),
            known: readField(known, id),
          },
          section,
        );
        if (value === undefined) sections.delete(id);
        else sections.set(id, value);
      }
      const document = { ...stored, sections: Object.fromEntries(sections) };

      if (remote === null || !isSameJson(document.sections, stored.sections)) {
        const bytes = serializeSettingsBackup(document);
        if (bytes.byteLength > SETTINGS_BACKUP_MAX_BYTES) {
          throw new SettingsBackupError('unexpected');
        }
        // If the response is lost, the next run must know that these settings may be stored.
        const isSameFile = record.backupId === (stored.backupId ?? null);
        updateRecord(run, {
          base: isSameFile ? base : null,
          attempt:
            isSameFile && unclear !== null
              ? (combineAttempts(unclear, fingerprint) as JsonObject)
              : fingerprint,
          backupId: stored.backupId ?? null,
        });
        try {
          await options
            .graph()
            .writeFileByPath(SETTINGS_BACKUP_PATH, bytes, remote?.eTag ?? null, () =>
              assertCurrent(run),
            );
        } catch (error) {
          assertCurrent(run);
          if (isRejected(error)) updateRecord(run, record);
          if (!isOutdated(error)) throw error;
          continue;
        }
        assertCurrent(run);
      }

      const lastBackupAtIso = new Date().toISOString();
      updateRecord(run, {
        base: fingerprint,
        attempt: null,
        backupId: stored.backupId ?? null,
        lastBackupAtIso,
      });
      publish({
        lastBackupAtIso,
        failure: hasUnreadableSection(document) ? 'section_unreadable' : null,
      });
      return;
    }
    throw new SettingsBackupError('connection');
  };

  const offerRestore = async (run: Run): Promise<void> => {
    const remote = await readRemote(run);
    offerWasChecked = true;
    publish({
      failure: null,
      restoreIsOffered:
        remote !== null &&
        hasAccountSettings(readKnownSettings(remote.document)) &&
        !hasAccountSettings(readLocalSettings(run.accountId)),
    });
  };

  const applyBackup = async (run: Run): Promise<void> => {
    publish({ operation: 'restoring' });
    const remote = await readRemote(run);
    if (remote === null) throw new SettingsBackupError('no_backup');
    const localFingerprint = await toFingerprint(readLocalSettings(run.accountId));
    assertCurrent(run);
    if (options.isWriteInProgress()) throw new SettingsBackupError('busy');

    const known = readKnownSettings(remote.document);
    const local = readLocalSettings(run.accountId);
    const compare = selectComparison(
      localState.read(run.accountId),
      remote.document,
      local,
      localFingerprint,
    );
    let isComplete = true;
    for (const section of SETTINGS_BACKUP_SECTIONS) {
      const { id } = section;
      const target = mergeForRestore(
        {
          base: readField(compare.base, id),
          attempt: readField(compare.attempt, id),
          local: local[id],
          remote: readField(remote.document.sections, id),
          known: known[id],
        },
        section,
      );
      if (isSameJson(target, local[id])) continue;
      try {
        if (isJsonObject(target)) section.apply(run.accountId, target);
        else section.remove?.(run.accountId);
      } catch {
        // The stored result below decides.
      }
      const stored = section.read(run.accountId);
      isComplete &&= isJsonObject(target)
        ? isRestored(target, stored)
        : section.remove === undefined || stored === undefined;
    }
    const lastBackupAtIso = remote.lastModifiedDateTime;
    publish({
      lastBackupAtIso,
      restoreIsOffered: false,
      failure: hasUnreadableSection(remote.document) ? 'section_unreadable' : null,
      restoreRevision: state.restoreRevision + 1,
    });

    // Only what both sides now share counts as backed up. Anything else is added to the file later.
    const shared = selectShared(readLocalSettings(run.accountId), known) as JsonObject;
    const fingerprint = await toFingerprint(shared);
    assertCurrent(run);
    localState.update(run.accountId, {
      base: fingerprint,
      attempt: null,
      backupId: remote.document.backupId ?? null,
      lastBackupAtIso,
      restoreWasDeclined: false,
    });
    schedule();
    if (!isComplete) throw new SettingsBackupError('restore_incomplete');
  };

  const runAutomatically = (): void => {
    if (accountId === null) return;
    if (options.isWriteInProgress()) {
      schedule();
      return;
    }
    const { base, attempt, restoreWasDeclined } = localState.read(accountId);
    if (base !== null || attempt !== null || hasAccountSettings(readLocalSettings(accountId))) {
      void enqueue((run) => backUp(run, false));
    } else if (!restoreWasDeclined && !offerWasChecked) {
      void enqueue(offerRestore);
    }
  };

  const schedule = (delayMs = SETTINGS_BACKUP_DEBOUNCE_MS): void => {
    if (accountId === null) return;
    clearTimeout(timer);
    timer = setTimeout(runAutomatically, Math.max(delayMs, retryNotBefore - Date.now()));
  };

  const unsubscribeSettings = onSettingsChanged(() => {
    if (accountId === null) return;
    if (state.restoreIsOffered && hasAccountSettings(readLocalSettings(accountId))) {
      publish({ restoreIsOffered: false });
    }
    schedule();
  });

  return {
    subscribe,

    activateAccount(nextAccountId): void {
      if (nextAccountId === accountId) return;
      accountId = nextAccountId;
      cancelRuns();
      schedule(0);
    },

    retry: () => schedule(),

    async backUpNow(): Promise<void> {
      await enqueue(async (run) => {
        if (options.isWriteInProgress()) throw new SettingsBackupError('busy');
        await backUp(run, true);
      });
    },

    restore: () => enqueue(applyBackup),

    declineRestore(): void {
      if (accountId === null) return;
      localState.update(accountId, { restoreWasDeclined: true });
      publish({ restoreIsOffered: false });
    },

    clearLocalState(): void {
      localState.clearAll();
      cancelRuns();
      schedule(0);
    },

    dispose(): void {
      accountId = null;
      cancelRuns();
      unsubscribeSettings();
    },
  };
};

export const appSettingsBackupController = createSettingsBackupController({
  graph: resolveAppGraphClient,
  getAccountId: () => resolveAppAuthClient().getSession().account?.homeAccountId ?? null,
  isOnline: resolveAppStartupIsOnline,
  isWriteInProgress: appDatabaseSession.isBusy,
});
