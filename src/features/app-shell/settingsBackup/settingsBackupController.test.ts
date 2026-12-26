// Verifies backup, merge and restore with the real stores against an in-memory OneDrive file.
import { readFileSync } from 'node:fs';
import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const browserStorage = vi.hoisted(() => {
  const values = new Map<string, string>();
  const localStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
  // The app stores resolve browser storage when their modules load.
  Object.assign(globalThis, { window: { localStorage, navigator: { onLine: true } } });
  return values;
});

import { appSelectedDriveItemBindingStore } from '@shared';
import { openRouterSettingsStore } from '../../receipt';
import { toDatabaseContextKey } from '../databaseSession';
import { appLastUsedAccountsStore } from '../lastUsedAccountsStore';
import {
  appManualTransferTemplateStore,
  type ManualTransferTemplate,
} from '../manualTransferTemplateStore';
import { readTransfersSortOrder, saveTransfersSortOrder } from '../routes/transfersSortOrder';
import { readTransfersSummaryPreferences } from '../routes/transfersSummaryPreferences';
import { readStartupTabPreference, saveStartupTabPreference } from '../startupTabPreference';
import {
  createSettingsBackupController,
  SETTINGS_BACKUP_DEBOUNCE_MS,
  type SettingsBackupController,
} from './settingsBackupController';

const ACCOUNT = 'account-a';
const BINDING = {
  driveId: 'drive-1',
  itemId: 'db-1',
  name: 'conspectus.db',
  parentPath: '/Finanzen',
};
const FILE_DATE = '2026-01-02T03:04:05Z';
const DATABASE_KEY = '["drive-1","db-1"]';
const CONTEXT_KEY = toDatabaseContextKey(ACCOUNT, BINDING);

type Json = Record<string, unknown>;
interface BackupFile extends Json {
  sections: Record<string, Json>;
}

const readFixture = (name: string): string =>
  readFileSync(new URL(`../../../../tests/fixtures/settings-backup/${name}`, import.meta.url), {
    encoding: 'utf-8',
  });

const createTemplate = (id: string, name = id): ManualTransferTemplate => ({
  id,
  name,
  buyplace: '',
  amountCents: null,
  fromAccountId: null,
  toAccountId: null,
  categoryIds: [],
});

/** One file per account with OneDrive's create and version semantics. */
const createOneDrive = () => {
  const files = new Map<string, { text: string; version: number }>();
  let activeAccount: string | null = ACCOUNT;
  const graph = {
    readFileByPath: vi.fn(async () => {
      const file = files.get(activeAccount ?? '');
      return file === undefined
        ? null
        : {
            eTag: `v${file.version}`,
            lastModifiedDateTime: FILE_DATE,
            bytes: new TextEncoder().encode(file.text),
          };
    }),
    writeFileByPath: vi.fn(
      async (
        _path: string,
        bytes: Uint8Array,
        expectedETag: string | null,
        assertContext?: () => void,
      ) => {
        assertContext?.();
        const account = activeAccount ?? '';
        const file = files.get(account);
        if ((file === undefined ? null : `v${file.version}`) !== expectedETag) {
          throw { code: 'conflict' };
        }
        const version = (file?.version ?? 0) + 1;
        files.set(account, { text: new TextDecoder().decode(bytes), version });
        return { eTag: `v${version}`, sizeBytes: bytes.length, lastModifiedDateTime: '' };
      },
    ),
  };
  return {
    graph,
    getAccountId: () => activeAccount,
    switchTo: (accountId: string | null) => {
      activeAccount = accountId;
    },
    text: (accountId = ACCOUNT) => files.get(accountId)?.text ?? null,
    read: (accountId = ACCOUNT) => JSON.parse(files.get(accountId)?.text ?? 'null') as BackupFile,
    put: (content: string | Json, accountId = ACCOUNT) => {
      files.set(accountId, {
        text: typeof content === 'string' ? content : JSON.stringify(content),
        version: (files.get(accountId)?.version ?? 0) + 1,
      });
    },
  };
};

let oneDrive: ReturnType<typeof createOneDrive>;
let controller: SettingsBackupController;
let isOnline: boolean;
let isWriteInProgress: boolean;

const runPending = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(SETTINGS_BACKUP_DEBOUNCE_MS);
  // Web Crypto completes outside the faked timers, so wait for the started digests themselves.
  for (let round = 0; round < 20; round += 1) {
    await Promise.all(vi.mocked(crypto.subtle.digest).mock.results.map(({ value }) => value));
    await new Promise((resolve) => setImmediate(resolve));
  }
};

const start = async (accountId: string | null = ACCOUNT): Promise<void> => {
  oneDrive.switchTo(accountId);
  appSelectedDriveItemBindingStore.setActiveAccountId(accountId);
  controller.activateAccount(accountId);
  await runPending();
};

const clearLocalSettings = (): void => {
  appSelectedDriveItemBindingStore.clear();
  openRouterSettingsStore.clear(ACCOUNT);
  appLastUsedAccountsStore.clearAll();
  appManualTransferTemplateStore.clearAll();
};

/** The same account opens the app on a device whose browser storage is empty. */
const switchToFreshDevice = async (): Promise<void> => {
  controller.dispose();
  clearLocalSettings();
  browserStorage.clear();
  controller = createController();
  await start();
};

const createController = (): SettingsBackupController =>
  createSettingsBackupController({
    graph: () => oneDrive.graph,
    getAccountId: () => oneDrive.getAccountId(),
    isOnline: () => isOnline,
    isWriteInProgress: () => isWriteInProgress,
  });

const setApiKey = (apiKey: string): void =>
  openRouterSettingsStore.write(ACCOUNT, {
    apiKey,
    visionModelId: null,
    transferModelId: null,
    transferRulesOverride: null,
  });

const templateIds = (file: BackupFile): unknown[] =>
  (file.sections.transferTemplates?.byDatabase as Record<string, Json[]>)[DATABASE_KEY]!.map(
    (template) => template.id,
  );

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.spyOn(crypto.subtle, 'digest');
  oneDrive = createOneDrive();
  isOnline = true;
  isWriteInProgress = false;
  controller = createController();
});

afterEach(() => {
  controller.dispose();
  clearLocalSettings();
  browserStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Forgets the last backup so that all local settings are written to the current file. */
const startWithoutSyncRecord = async (): Promise<void> => {
  controller.dispose();
  browserStorage.delete('conspectus.settingsBackup');
  controller = createController();
  await start();
};

describe('compatibility of the backup file', () => {
  it('restores every section of the frozen version 1 file', async () => {
    oneDrive.put(readFixture('v1.json'));
    await start();

    expect(await controller.restore()).toBe(true);

    expect(readStartupTabPreference()).toBe('transfers');
    expect(readTransfersSortOrder()).toBe('newest-first');
    expect(readTransfersSummaryPreferences()).toEqual({
      showIncome: true,
      showExpenses: false,
      showBalance: true,
    });
    expect(get(appSelectedDriveItemBindingStore)).toEqual(BINDING);
    expect(get(appManualTransferTemplateStore)[CONTEXT_KEY]).toEqual([
      {
        id: 'template-rent',
        name: 'Miete',
        buyplace: 'Hausverwaltung Müller',
        amountCents: 85000,
        fromAccountId: 3,
        toAccountId: 2,
        categoryIds: [4, 7],
      },
      createTemplate('template-coffee', 'Kaffee'),
    ]);
    expect(appLastUsedAccountsStore.getForContext(CONTEXT_KEY)).toEqual({
      manualFromAccountId: 3,
      manualToAccountId: null,
      receiptSourceAccountId: 5,
    });
    expect(openRouterSettingsStore.read(ACCOUNT)).toEqual({
      apiKey: 'sk-or-v1-fixture',
      visionModelId: 'vendor/vision',
      visionReasoning: {
        modelId: 'vendor/vision',
        capabilities: { mandatory: false, supportedEfforts: ['low', 'high'] },
        selectedEffort: 'high',
      },
      transferModelId: 'vendor/text:free',
      transcriptionModelId: 'vendor/speech',
      transferRulesOverride: '- Obst und Gemüse [Essen]',
    });
  });

  it('writes the version 1 file again from restored settings', async () => {
    oneDrive.put(readFixture('v1.json'));
    await start();
    await controller.restore();
    oneDrive.put('{"format":"conspectus-mobile-settings","schemaVersion":1,"sections":{}}');

    await startWithoutSyncRecord();

    expect(oneDrive.read().sections).toEqual(JSON.parse(readFixture('v1.json')).sections);
  });

  it('keeps all unknown data of a newer version when an older one changes settings', async () => {
    const newer = JSON.parse(readFixture('newer-version.json')) as BackupFile;
    oneDrive.put(newer);
    await start();
    await controller.restore();
    await runPending();

    saveTransfersSortOrder('oldest-first');
    appManualTransferTemplateStore.save(CONTEXT_KEY, {
      ...createTemplate('template-rent', 'Warmmiete'),
      amountCents: 85000,
      fromAccountId: 3,
      toAccountId: 2,
    });
    openRouterSettingsStore.write(ACCOUNT, {
      ...openRouterSettingsStore.read(ACCOUNT)!,
      visionModelId: 'vendor/other-vision',
    });
    await runPending();

    const expected = structuredClone(newer);
    expected.sections.transferList!.sortOrder = 'oldest-first';
    const templates = expected.sections.transferTemplates!.byDatabase as Record<string, Json[]>;
    templates[DATABASE_KEY]![1]!.name = 'Warmmiete';
    // The unknown temperature belonged to the replaced model.
    expected.sections.openRouter!.receiptModel = { id: 'vendor/other-vision' };
    // Settings the newer file did not contain are added.
    expected.sections.monthlySummary = {
      showIncome: false,
      showExpenses: true,
      showBalance: false,
    };
    expected.sections.lastUsedAccounts = { byDatabase: {} };
    expect(oneDrive.read()).toEqual(expected);
  });

  it('skips a damaged section, restores the others and leaves the damage in the file', async () => {
    const damaged = JSON.parse(readFixture('v1.json')) as BackupFile;
    damaged.sections.openRouter = { apiKey: 42 };
    damaged.sections.monthlySummary = 'broken' as unknown as Json;
    oneDrive.put(damaged);
    await start();
    await controller.restore();
    await runPending();

    expect(readStartupTabPreference()).toBe('transfers');
    expect(get(appSelectedDriveItemBindingStore)).toEqual(BINDING);
    expect(get(controller).failure).toBe('section_unreadable');
    expect(oneDrive.read()).toEqual(damaged);
  });

  it.each([
    ['invalid JSON', '{"format":"conspectus-mobile-settings",'],
    ['another format', '{"format":"other","schemaVersion":1,"sections":{}}'],
    ['too much data', null],
  ])('never overwrites a file with %s', async (_label, content) => {
    if (content === null) {
      oneDrive.graph.readFileByPath.mockResolvedValue({ eTag: 'v1', bytes: null } as never);
    } else {
      oneDrive.put(content);
    }
    await start();
    appSelectedDriveItemBindingStore.setBinding(BINDING);
    await runPending();
    await controller.backUpNow();

    expect(oneDrive.text()).toBe(content);
    expect(oneDrive.graph.writeFileByPath).not.toHaveBeenCalled();
    expect(get(controller).failure).toBe('file_unreadable');
  });
});

describe('automatic backup', () => {
  it('creates the first backup of an existing installation once', async () => {
    await start();
    appSelectedDriveItemBindingStore.setBinding(BINDING);
    setApiKey('sk-first');
    await runPending();

    expect(oneDrive.read().sections).toMatchObject({
      openRouter: { apiKey: 'sk-first' },
      database: { binding: BINDING },
    });
    expect(oneDrive.text()).not.toContain(ACCOUNT);

    controller.dispose();
    controller = createController();
    oneDrive.graph.readFileByPath.mockClear();
    await start();
    expect(oneDrive.graph.readFileByPath).not.toHaveBeenCalled();
    expect(oneDrive.graph.writeFileByPath).toHaveBeenCalledOnce();
  });

  it('does not let the defaults of a fresh device replace backed-up values', async () => {
    const backup = JSON.parse(readFixture('v1.json')) as BackupFile;
    oneDrive.put(backup);
    await start();
    controller.declineRestore();
    appSelectedDriveItemBindingStore.setBinding(BINDING);
    await runPending();

    expect(oneDrive.read()).toEqual(backup);
    expect(get(controller)).toMatchObject({ failure: null, restoreIsOffered: false });
  });

  it('keeps unrelated changes of two devices and propagates only known deletions', async () => {
    await start();
    appSelectedDriveItemBindingStore.setBinding(BINDING);
    for (const id of ['shared', 'obsolete']) {
      appManualTransferTemplateStore.save(CONTEXT_KEY, createTemplate(id));
    }
    await runPending();

    const other = oneDrive.read();
    const templates = other.sections.transferTemplates!.byDatabase as Record<string, unknown[]>;
    templates[DATABASE_KEY]!.push(createTemplate('from-other-device'));
    other.sections.startup = { tab: 'add' };
    oneDrive.put(other);

    appManualTransferTemplateStore.remove(CONTEXT_KEY, 'obsolete');
    appManualTransferTemplateStore.save(CONTEXT_KEY, createTemplate('from-this-device'));
    saveTransfersSortOrder('newest-first');
    await runPending();

    expect(templateIds(oneDrive.read())).toEqual([
      'shared',
      'from-other-device',
      'from-this-device',
    ]);
    expect(oneDrive.read().sections).toMatchObject({
      startup: { tab: 'add' },
      transferList: { sortOrder: 'newest-first' },
    });
  });

  it('does not bring back what another device deleted', async () => {
    await start();
    appSelectedDriveItemBindingStore.setBinding(BINDING);
    setApiKey('sk-shared');
    appManualTransferTemplateStore.save(CONTEXT_KEY, createTemplate('deleted-elsewhere'));
    await runPending();

    const other = oneDrive.read();
    delete other.sections.openRouter;
    other.sections.transferTemplates = { byDatabase: {} };
    oneDrive.put(other);
    saveStartupTabPreference('add');
    await runPending();

    expect(oneDrive.read().sections.openRouter).toBeUndefined();
    expect(oneDrive.text()).not.toContain('deleted-elsewhere');
    expect(oneDrive.read().sections.startup).toEqual({ tab: 'add' });
  });

  it.each([
    ['another device creates the file first', null],
    ['another device updates the file first', readFixture('v1.json')],
  ])('merges again when %s', async (_label, initial) => {
    if (initial !== null) oneDrive.put(initial);
    await start();
    const write = oneDrive.graph.writeFileByPath.getMockImplementation()!;
    oneDrive.graph.writeFileByPath.mockImplementationOnce(async (...args) => {
      const winner = JSON.parse(readFixture('v1.json')) as BackupFile;
      winner.sections.transferList = { sortOrder: 'newest-first', winner: true };
      oneDrive.put(winner);
      return write(...args);
    });
    appSelectedDriveItemBindingStore.setBinding(BINDING);
    appManualTransferTemplateStore.save(CONTEXT_KEY, createTemplate('mine'));
    await runPending();

    expect(templateIds(oneDrive.read())).toEqual(['template-rent', 'template-coffee', 'mine']);
    expect(oneDrive.read().sections.transferList).toMatchObject({ winner: true });
    expect(get(controller).failure).toBeNull();
  });

  it('gives up after repeated conflicts and succeeds on a later trigger', async () => {
    await start();
    oneDrive.graph.writeFileByPath.mockRejectedValue({ code: 'conflict' });
    appSelectedDriveItemBindingStore.setBinding(BINDING);
    await runPending();
    expect(oneDrive.graph.writeFileByPath.mock.calls.length).toBeLessThan(10);
    expect(get(controller)).toMatchObject({ failure: 'connection', operation: 'idle' });

    oneDrive.graph.writeFileByPath.mockReset();
    oneDrive.graph.writeFileByPath.mockImplementation(async (_path, bytes) => {
      oneDrive.put(new TextDecoder().decode(bytes));
      return { eTag: 'v1', sizeBytes: 0, lastModifiedDateTime: '' };
    });
    controller.retry();
    await runPending();
    expect(oneDrive.read().sections.database).toEqual({ binding: BINDING });
    expect(get(controller).failure).toBeNull();
  });

  it('repeats a first backup whose upload failed', async () => {
    await start();
    oneDrive.graph.writeFileByPath.mockRejectedValueOnce({ code: 'network_error' });
    appSelectedDriveItemBindingStore.setBinding(BINDING);
    await runPending();
    expect(oneDrive.text()).toBeNull();

    controller.retry();
    await runPending();
    expect(oneDrive.read().sections.database).toEqual({ binding: BINDING });
  });

  it('waits for a running transfer write, for a connection and for the end of throttling', async () => {
    await start();
    isWriteInProgress = true;
    appSelectedDriveItemBindingStore.setBinding(BINDING);
    await runPending();
    expect(oneDrive.graph.writeFileByPath).not.toHaveBeenCalled();

    isWriteInProgress = false;
    isOnline = false;
    await runPending();
    expect(oneDrive.graph.writeFileByPath).not.toHaveBeenCalled();
    expect(get(controller).failure).toBe('offline');

    isOnline = true;
    oneDrive.graph.readFileByPath.mockRejectedValueOnce({
      code: 'network_error',
      retryAfterMs: 60_000,
    });
    controller.retry();
    await runPending();
    controller.retry();
    await runPending();
    expect(oneDrive.text()).toBeNull();
    await vi.advanceTimersByTimeAsync(60_000);
    await runPending();
    expect(oneDrive.text()).not.toBeNull();
  });
});

describe('data deleted on another device', () => {
  /** Applies a change of another device to the file. */
  const changeElsewhere = (change: (sections: BackupFile['sections']) => void): void => {
    const file = oneDrive.read();
    change(file.sections);
    oneDrive.put(file);
  };
  const deleteElsewhere = (): void =>
    changeElsewhere((sections) => {
      delete sections.openRouter;
      sections.transferTemplates = { byDatabase: {} };
    });

  beforeEach(async () => {
    await start();
    appSelectedDriveItemBindingStore.setBinding(BINDING);
    setApiKey('sk-old');
    appManualTransferTemplateStore.save(CONTEXT_KEY, createTemplate('old'));
    await runPending();
  });

  it('is removed here by a restore and does not return to the file', async () => {
    deleteElsewhere();
    appManualTransferTemplateStore.save(CONTEXT_KEY, createTemplate('new'));

    expect(await controller.restore()).toBe(true);
    expect(openRouterSettingsStore.read(ACCOUNT)).toBeNull();
    expect(get(appManualTransferTemplateStore)[CONTEXT_KEY]).toEqual([createTemplate('new')]);

    await runPending();
    expect(oneDrive.read().sections.openRouter).toBeUndefined();
    expect(templateIds(oneDrive.read())).toEqual(['new']);
  });

  it('keeps a key that was entered here after the last backup', async () => {
    deleteElsewhere();
    setApiKey('sk-new');
    await controller.restore();
    await runPending();
    expect(oneDrive.read().sections.openRouter).toEqual({ apiKey: 'sk-new' });
  });

  it('keeps a template that was edited here after the last backup', async () => {
    deleteElsewhere();
    appManualTransferTemplateStore.save(CONTEXT_KEY, createTemplate('old', 'Edited'));
    await controller.restore();
    await runPending();
    expect(get(appManualTransferTemplateStore)[CONTEXT_KEY]).toEqual([
      createTemplate('old', 'Edited'),
    ]);
    expect(templateIds(oneDrive.read())).toEqual(['old']);
  });

  it('does not upload the deleted key again with another OpenRouter change', async () => {
    deleteElsewhere();
    openRouterSettingsStore.write(ACCOUNT, {
      ...openRouterSettingsStore.read(ACCOUNT)!,
      visionModelId: 'vendor/vision',
    });
    await runPending();
    expect(oneDrive.text()).not.toContain('sk-old');

    setApiKey('sk-new');
    await runPending();
    expect(oneDrive.read().sections.openRouter).toEqual({ apiKey: 'sk-new' });
  });

  it('is not assumed when the file was deleted and another device started a new one', async () => {
    oneDrive.put(readFixture('v1.json'));

    await controller.restore();
    expect(get(appManualTransferTemplateStore)[CONTEXT_KEY]!.map(({ id }) => id)).toContain('old');
    await runPending();
    expect(templateIds(oneDrive.read())).toContain('old');
  });
});

describe('OpenRouter key', () => {
  const backUpKey = async (): Promise<void> => {
    await start();
    appSelectedDriveItemBindingStore.setBinding(BINDING);
    setApiKey('sk-secret');
    await runPending();
  };

  it('is removed from the file when it is deleted, and never kept in the sync record', async () => {
    await backUpKey();
    expect(oneDrive.text()).toContain('sk-secret');
    expect(browserStorage.get('conspectus.settingsBackup')).not.toContain('sk-secret');

    openRouterSettingsStore.clear(ACCOUNT);
    await runPending();
    expect(oneDrive.text()).not.toContain('sk-secret');
    expect(oneDrive.read().sections.database).toEqual({ binding: BINDING });
  });

  it('is removed even if it was deleted during an upload with an unknown outcome', async () => {
    await start();
    appSelectedDriveItemBindingStore.setBinding(BINDING);
    await runPending();

    const write = oneDrive.graph.writeFileByPath.getMockImplementation()!;
    oneDrive.graph.writeFileByPath.mockImplementationOnce(async (...args) => {
      await write(...args);
      openRouterSettingsStore.clear(ACCOUNT);
      throw { code: 'network_error' };
    });
    setApiKey('sk-secret');
    await runPending();
    expect(oneDrive.text()).toContain('sk-secret');

    await runPending();
    expect(oneDrive.text()).not.toContain('sk-secret');
  });

  it('replaces the backed-up key only when the key changed on this device', async () => {
    await backUpKey();
    const other = oneDrive.read();
    other.sections.openRouter!.apiKey = 'sk-other-device';
    oneDrive.put(other);

    saveStartupTabPreference('add');
    await runPending();
    expect(oneDrive.read().sections.openRouter!.apiKey).toBe('sk-other-device');

    setApiKey('sk-changed-here');
    await runPending();
    expect(oneDrive.read().sections.openRouter!.apiKey).toBe('sk-changed-here');
  });
});

describe('unknown data inside a stored object', () => {
  it.each([
    ['stays while the object is the same', 'db-1', 'renamed.db', 'https://example.com/db'],
    ['is dropped when another object replaces it', 'db-2', 'conspectus.db', undefined],
  ])('%s', async (_label, itemId, name, webUrl) => {
    oneDrive.put(readFixture('newer-version.json'));
    await start();
    await controller.restore();
    await runPending();

    appSelectedDriveItemBindingStore.setBinding({ ...BINDING, itemId, name });
    await runPending();
    expect(oneDrive.read().sections.database!.binding).toEqual({
      ...BINDING,
      itemId,
      name,
      ...(webUrl === undefined ? {} : { webUrl }),
    });
  });
});

describe('uploads with an unknown outcome', () => {
  beforeEach(async () => {
    await start();
    appSelectedDriveItemBindingStore.setBinding(BINDING);
    await runPending();
  });

  const failNextUpload = (arrives = false): void => {
    const write = oneDrive.graph.writeFileByPath.getMockImplementation()!;
    oneDrive.graph.writeFileByPath.mockImplementationOnce(async (...args) => {
      if (arrives) await write(...args);
      throw { code: 'network_error', status: 503 };
    });
  };

  it('do not hide later changes and deletions, even after another failed upload', async () => {
    failNextUpload(true);
    saveStartupTabPreference('add');
    appManualTransferTemplateStore.save(CONTEXT_KEY, createTemplate('arrived'));
    await runPending();

    failNextUpload();
    saveStartupTabPreference('accounts');
    appManualTransferTemplateStore.remove(CONTEXT_KEY, 'arrived');
    await runPending();
    expect(oneDrive.text()).toContain('arrived');

    controller.retry();
    await runPending();
    expect(oneDrive.read().sections).toMatchObject({
      startup: { tab: 'accounts' },
      transferTemplates: { byDatabase: {} },
    });
  });

  it('do not let a restore remove settings that never reached the file', async () => {
    failNextUpload();
    setApiKey('sk-new');
    appManualTransferTemplateStore.save(CONTEXT_KEY, createTemplate('new'));
    await runPending();

    expect(await controller.restore()).toBe(true);
    expect(openRouterSettingsStore.read(ACCOUNT)?.apiKey).toBe('sk-new');
    expect(get(appManualTransferTemplateStore)[CONTEXT_KEY]).toEqual([createTemplate('new')]);

    await runPending();
    expect(oneDrive.read().sections.openRouter).toEqual({ apiKey: 'sk-new' });
    expect(templateIds(oneDrive.read())).toEqual(['new']);
  });

  it('do not let the local record grow with every failure', async () => {
    const recordSizes: number[] = [];
    for (let round = 0; round < 6; round += 1) {
      failNextUpload();
      appManualTransferTemplateStore.save(CONTEXT_KEY, createTemplate('same', `Name ${round}`));
      await runPending();
      recordSizes.push(browserStorage.get('conspectus.settingsBackup')!.length);
    }
    expect(recordSizes.at(-1)).toBe(recordSizes[1]);
  });

  it('do not include a rejection because OneDrive is full', async () => {
    oneDrive.graph.writeFileByPath.mockRejectedValueOnce({ code: 'network_error', status: 507 });
    saveStartupTabPreference('add');
    await runPending();
    expect(get(controller).failure).toBe('storage_full');
    expect(JSON.parse(browserStorage.get('conspectus.settingsBackup')!)).toMatchObject({
      stateByAccountId: { [ACCOUNT]: { attempt: null } },
    });
  });
});

describe('restore', () => {
  it('offers a backup on a fresh device and changes nothing before it is accepted', async () => {
    await start();
    appSelectedDriveItemBindingStore.setBinding(BINDING);
    appManualTransferTemplateStore.save(CONTEXT_KEY, createTemplate('kept'));
    await runPending();
    const backup = oneDrive.text();

    await switchToFreshDevice();
    expect(get(controller).restoreIsOffered).toBe(true);
    expect(get(appSelectedDriveItemBindingStore)).toBeNull();

    controller.declineRestore();
    controller.dispose();
    controller = createController();
    await start();
    expect(get(controller).restoreIsOffered).toBe(false);
    expect(oneDrive.text()).toBe(backup);

    expect(await controller.restore()).toBe(true);
    expect(get(controller).lastBackupAtIso).toBe(FILE_DATE);
    expect(get(appSelectedDriveItemBindingStore)).toEqual(BINDING);
    expect(get(appManualTransferTemplateStore)[CONTEXT_KEY]).toEqual([createTemplate('kept')]);
  });

  it.each([
    'conspectus.startupTab',
    'conspectus.selectedDriveItemBinding',
    'conspectus.lastUsedAccounts',
  ])('reports that %s silently failed to save', async (failingKey) => {
    oneDrive.put(readFixture('v1.json'));
    await start();
    const save = window.localStorage.setItem;
    vi.spyOn(window.localStorage, 'setItem').mockImplementation((key, value) => {
      if (key === failingKey) throw new Error('Quota exceeded.');
      save(key, value);
    });

    expect(await controller.restore()).toBe(false);
    expect(get(controller).failure).toBe('restore_incomplete');
    expect(readTransfersSortOrder()).toBe('newest-first');
  });

  it('replaces local values but keeps templates that were never backed up', async () => {
    await start();
    appSelectedDriveItemBindingStore.setBinding(BINDING);
    appManualTransferTemplateStore.save(CONTEXT_KEY, createTemplate('deleted-elsewhere'));
    await runPending();
    oneDrive.put({ ...JSON.parse(readFixture('v1.json')), backupId: oneDrive.read().backupId });

    isOnline = false;
    saveStartupTabPreference('add');
    appManualTransferTemplateStore.save(CONTEXT_KEY, createTemplate('new-here'));
    await runPending();
    isOnline = true;
    await controller.restore();
    expect(readStartupTabPreference()).toBe('transfers');
    const expectedIds = ['template-rent', 'template-coffee', 'new-here'];
    expect(
      get(appManualTransferTemplateStore)
        [CONTEXT_KEY]!.map(({ id }) => id)
        .sort(),
    ).toEqual([...expectedIds].sort());

    await runPending();
    expect(templateIds(oneDrive.read())).toEqual(expectedIds);
  });

  it('reports a missing backup and refuses to run during a transfer write', async () => {
    await start();
    expect(await controller.restore()).toBe(false);
    expect(get(controller).failure).toBe('no_backup');

    oneDrive.put(readFixture('v1.json'));
    isWriteInProgress = true;
    expect(await controller.restore()).toBe(false);
    expect(get(controller).failure).toBe('busy');
    expect(get(appSelectedDriveItemBindingStore)).toBeNull();
  });
});

describe('account switch and local reset', () => {
  it('never writes the settings of one account to the file of another', async () => {
    await start();
    const write = oneDrive.graph.writeFileByPath.getMockImplementation()!;
    let continueUpload = (): void => {};
    oneDrive.graph.writeFileByPath.mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => {
        continueUpload = resolve;
      });
      return write(...args);
    });
    appSelectedDriveItemBindingStore.setBinding(BINDING);
    setApiKey('sk-account-a');
    await runPending();

    await start('account-b');
    continueUpload();
    await runPending();

    expect(oneDrive.text('account-b')).toBeNull();
    expect(oneDrive.text(ACCOUNT)).toBeNull();
    expect(get(controller)).toMatchObject({ operation: 'idle', failure: null });
  });

  it('does not apply a backup that was requested before the account changed', async () => {
    oneDrive.put(readFixture('v1.json'));
    await start();
    const read = oneDrive.graph.readFileByPath.getMockImplementation()!;
    oneDrive.graph.readFileByPath.mockImplementationOnce(async () => {
      const file = await read();
      oneDrive.switchTo('account-b');
      appSelectedDriveItemBindingStore.setActiveAccountId('account-b');
      controller.activateAccount('account-b');
      return file;
    });

    expect(await controller.restore()).toBe(false);
    expect(get(appSelectedDriveItemBindingStore)).toBeNull();
    expect(readStartupTabPreference()).toBe('accounts');
    expect(openRouterSettingsStore.read('account-b')).toBeNull();
  });

  it('keeps the backup after a local reset and offers it again', async () => {
    await start();
    appSelectedDriveItemBindingStore.setBinding(BINDING);
    setApiKey('sk-secret');
    appManualTransferTemplateStore.save(CONTEXT_KEY, createTemplate('kept'));
    saveStartupTabPreference('add');
    await runPending();
    const backup = oneDrive.text();

    clearLocalSettings();
    controller.clearLocalState();
    await runPending();

    expect(oneDrive.text()).toBe(backup);
    expect(browserStorage.has('conspectus.settingsBackup')).toBe(false);
    expect(get(controller)).toMatchObject({ restoreIsOffered: true, lastBackupAtIso: null });
  });
});
