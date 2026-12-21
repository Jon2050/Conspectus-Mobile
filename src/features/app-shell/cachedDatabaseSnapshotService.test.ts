import fs from 'node:fs';
import { createHash } from 'node:crypto';
// Verifies downloaded OneDrive DB snapshots are validated before they can replace the cached offline snapshot.
import 'fake-indexeddb/auto';

import { describe, expect, it, vi } from 'vitest';
import { createDexieCacheStore } from '@cache';
import { createBrowserDbRuntime, createSqlJsLoader, SQLITE_DATABASE_HEADER } from '@db';

import {
  createCachedDatabaseSnapshotService,
  createSqliteSnapshotValidator,
  type CachedDatabaseSnapshotValidator,
} from './cachedDatabaseSnapshotService';

import type { CachedDatabaseSnapshot, CacheStore } from '@cache';
import type { DriveItemBinding, GraphClient, GraphFileMetadata } from '@graph';

const createSqliteBytes = (payloadBytes: readonly number[] = [1, 2, 3, 4]): Uint8Array =>
  Uint8Array.from([...SQLITE_DATABASE_HEADER, ...payloadBytes]);

const createMockSnapshotValidator = (): CachedDatabaseSnapshotValidator => ({
  validate: vi.fn(async () => {}),
});

const resolveNodeWasmPath = (): string =>
  `${process.cwd().replaceAll('\\', '/')}/node_modules/sql.js/dist/sql-wasm.wasm`;

const createValidSqliteSnapshotBytes = async (): Promise<Uint8Array> => {
  const sqlJsRuntime = await createSqlJsLoader({
    resolveWasmAssetUrl: resolveNodeWasmPath,
  }).load();
  const database = new sqlJsRuntime.Database();

  database.exec(fs.readFileSync('docs/reference/conspectus-live-schema.sql', 'utf8'));
  database.exec(`
    INSERT INTO account_type VALUES (1, 'Income'), (2, 'Spendings');
    INSERT INTO account (account_id, name, ac_type_id) VALUES (1, 'Income', 1), (2, 'Spendings', 2);
    INSERT INTO transfer_type VALUES (1, 'Expense'), (2, 'Income'), (3, 'Internal');
  `);
  const bytes = database.export();
  database.close();

  return bytes;
};

const DRIVE_ITEM_BINDING: DriveItemBinding = {
  driveId: 'drive-123',
  itemId: 'item-456',
  name: 'conspectus.db',
  parentPath: '/Finance',
};
const DOWNLOAD_URL = 'https://download.example.com/conspectus.db';

const createMetadata = (
  overrides: Partial<GraphFileMetadata> = {},
  defaultBytes = createSqliteBytes(),
): GraphFileMetadata => ({
  eTag: '"etag-1"',
  sizeBytes: defaultBytes.length,
  lastModifiedDateTime: '2026-03-11T08:30:00.000Z',
  ...overrides,
});

const deleteDatabase = async (databaseName: string): Promise<void> => {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(databaseName);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error(`Failed to delete ${databaseName}.`));
    request.onblocked = () => reject(new Error(`Deleting ${databaseName} was blocked.`));
  });
};

describe('cached database snapshot service', () => {
  it('does not promote bytes if the remote version changes during download', async () => {
    const bytes = createSqliteBytes();
    const graph = {
      getFileDownloadUrl: vi.fn(async () => DOWNLOAD_URL),
      downloadFile: vi.fn(async () => bytes),
      getFileMetadata: vi.fn(async () => createMetadata({ eTag: 'new-version' }, bytes)),
    };
    const cache = { writeSnapshot: vi.fn(async () => {}) };
    const validator = createMockSnapshotValidator();
    const service = createCachedDatabaseSnapshotService(graph, cache, {
      snapshotValidator: validator,
    });
    await expect(
      service.downloadAndCacheSnapshot(DRIVE_ITEM_BINDING, createMetadata({}, bytes)),
    ).rejects.toMatchObject({ name: 'SnapshotVersionError' });
    expect(cache.writeSnapshot).not.toHaveBeenCalled();
    expect(validator.validate).not.toHaveBeenCalled();
  });
  it('uses the transient URL from the metadata response', async () => {
    const bytes = createSqliteBytes();
    const graph = {
      getFileDownloadUrl: vi.fn(async () => DOWNLOAD_URL),
      downloadFile: vi.fn(async () => bytes),
    };
    const service = createCachedDatabaseSnapshotService(
      graph,
      { writeSnapshot: vi.fn(async () => {}) },
      { snapshotValidator: createMockSnapshotValidator() },
    );
    await service.downloadAndCacheSnapshot(DRIVE_ITEM_BINDING, {
      ...createMetadata({}, bytes),
      downloadUrl: DOWNLOAD_URL,
    });
    expect(graph.getFileDownloadUrl).not.toHaveBeenCalled();
  });
  it('downloads a fresh OneDrive DB and persists the validated snapshot', async () => {
    const dbBytes = createSqliteBytes([9, 8, 7]);
    const graphClient: Pick<GraphClient, 'getFileDownloadUrl' | 'downloadFile'> = {
      getFileDownloadUrl: vi.fn(async () => DOWNLOAD_URL),
      downloadFile: vi.fn(async () => dbBytes),
    };
    const cacheStore: Pick<CacheStore, 'writeSnapshot'> = {
      writeSnapshot: vi.fn(async () => {}),
    };
    const snapshotValidator = createMockSnapshotValidator();
    const now = new Date('2026-03-11T09:45:00.000Z');
    const service = createCachedDatabaseSnapshotService(graphClient, cacheStore, {
      now: () => now,
      snapshotValidator,
    });
    const metadata = createMetadata({}, dbBytes);

    const snapshot = await service.downloadAndCacheSnapshot(DRIVE_ITEM_BINDING, metadata);

    expect(graphClient.getFileDownloadUrl).toHaveBeenCalledWith(DRIVE_ITEM_BINDING, undefined);
    expect(graphClient.downloadFile).toHaveBeenCalledWith(DOWNLOAD_URL, undefined, undefined);
    const expectedSha256 = createHash('sha256').update(dbBytes).digest('hex');
    expect(snapshot).toEqual<CachedDatabaseSnapshot>({
      binding: DRIVE_ITEM_BINDING,
      metadata: {
        eTag: '"etag-1"',
        lastSyncAtIso: '2026-03-11T09:45:00.000Z',
        sha256: expectedSha256,
      },
      dbBytes,
    });
    expect(snapshotValidator.validate).toHaveBeenCalledWith(dbBytes, undefined);
    expect(cacheStore.writeSnapshot).toHaveBeenCalledWith(snapshot);
  });

  it('rejects empty downloads before they can overwrite the cache', async () => {
    const graphClient: Pick<GraphClient, 'getFileDownloadUrl' | 'downloadFile'> = {
      getFileDownloadUrl: vi.fn(async () => DOWNLOAD_URL),
      downloadFile: vi.fn(async () => new Uint8Array()),
    };
    const cacheStore: Pick<CacheStore, 'writeSnapshot'> = {
      writeSnapshot: vi.fn(async () => {}),
    };
    const snapshotValidator = createMockSnapshotValidator();
    const service = createCachedDatabaseSnapshotService(graphClient, cacheStore, {
      snapshotValidator,
    });

    await expect(
      service.downloadAndCacheSnapshot(
        DRIVE_ITEM_BINDING,
        createMetadata({ sizeBytes: 0 }, new Uint8Array()),
      ),
    ).rejects.toThrow('The selected OneDrive database file is empty and cannot be cached.');
    expect(snapshotValidator.validate).not.toHaveBeenCalled();
    expect(cacheStore.writeSnapshot).not.toHaveBeenCalled();
  });

  it('rejects size mismatches before writing a new snapshot', async () => {
    const dbBytes = createSqliteBytes([1, 2, 3]);
    const graphClient: Pick<GraphClient, 'getFileDownloadUrl' | 'downloadFile'> = {
      getFileDownloadUrl: vi.fn(async () => DOWNLOAD_URL),
      downloadFile: vi.fn(async () => dbBytes),
    };
    const cacheStore: Pick<CacheStore, 'writeSnapshot'> = {
      writeSnapshot: vi.fn(async () => {}),
    };
    const snapshotValidator = createMockSnapshotValidator();
    const service = createCachedDatabaseSnapshotService(graphClient, cacheStore, {
      snapshotValidator,
    });

    await expect(
      service.downloadAndCacheSnapshot(
        DRIVE_ITEM_BINDING,
        createMetadata({ sizeBytes: dbBytes.length + 5 }, dbBytes),
      ),
    ).rejects.toThrow('The downloaded OneDrive database size did not match the expected metadata.');
    expect(snapshotValidator.validate).not.toHaveBeenCalled();
    expect(cacheStore.writeSnapshot).not.toHaveBeenCalled();
  });

  it('keeps the previous cached snapshot when downloaded bytes fail full SQLite validation', async () => {
    const databaseName = `conspectus-mobile-cache-test-${crypto.randomUUID()}`;
    const cacheStore = createDexieCacheStore({ databaseName });
    const previousBytes = await createValidSqliteSnapshotBytes();
    const previousSnapshot: CachedDatabaseSnapshot = {
      binding: DRIVE_ITEM_BINDING,
      metadata: {
        eTag: '"etag-previous"',
        lastSyncAtIso: '2026-03-10T19:00:00.000Z',
      },
      dbBytes: previousBytes,
    };
    const corruptBytes = createSqliteBytes([0xde, 0xad, 0xbe, 0xef]);
    const graphClient: Pick<GraphClient, 'getFileDownloadUrl' | 'downloadFile'> = {
      getFileDownloadUrl: vi.fn(async () => DOWNLOAD_URL),
      downloadFile: vi.fn(async () => corruptBytes),
    };
    const service = createCachedDatabaseSnapshotService(graphClient, cacheStore, {
      snapshotValidator: createSqliteSnapshotValidator(
        createBrowserDbRuntime(
          createSqlJsLoader({
            resolveWasmAssetUrl: resolveNodeWasmPath,
          }),
        ),
      ),
    });

    try {
      await cacheStore.writeSnapshot(previousSnapshot);

      await expect(
        service.downloadAndCacheSnapshot(
          DRIVE_ITEM_BINDING,
          createMetadata({ sizeBytes: corruptBytes.length }, corruptBytes),
        ),
      ).rejects.toMatchObject({
        name: 'DbRuntimeError',
        code: 'db_open_failed',
      });

      await expect(cacheStore.readSnapshot(DRIVE_ITEM_BINDING)).resolves.toEqual(previousSnapshot);
    } finally {
      cacheStore.closeConnections();
      await deleteDatabase(databaseName);
    }
  });

  it('accepts snapshots that pass real SQLite open and pragma validation', async () => {
    const dbBytes = await createValidSqliteSnapshotBytes();
    const graphClient: Pick<GraphClient, 'getFileDownloadUrl' | 'downloadFile'> = {
      getFileDownloadUrl: vi.fn(async () => DOWNLOAD_URL),
      downloadFile: vi.fn(async () => dbBytes),
    };
    const cacheStore: Pick<CacheStore, 'writeSnapshot'> = {
      writeSnapshot: vi.fn(async () => {}),
    };
    const service = createCachedDatabaseSnapshotService(graphClient, cacheStore, {
      snapshotValidator: createSqliteSnapshotValidator(
        createBrowserDbRuntime(
          createSqlJsLoader({
            resolveWasmAssetUrl: resolveNodeWasmPath,
          }),
        ),
      ),
    });

    await expect(
      service.downloadAndCacheSnapshot(DRIVE_ITEM_BINDING, createMetadata({}, dbBytes)),
    ).resolves.toMatchObject({
      binding: DRIVE_ITEM_BINDING,
      metadata: {
        eTag: '"etag-1"',
      },
      dbBytes,
    });
    expect(cacheStore.writeSnapshot).toHaveBeenCalledTimes(1);
  });

  it('disposes a prepared snapshot and skips adoption when cache persistence or abort fails', async () => {
    const dbBytes = await createValidSqliteSnapshotBytes();
    const dispose = vi.fn();
    const prepared = { snapshotBytes: dbBytes, dispose };
    const snapshotValidator: CachedDatabaseSnapshotValidator = {
      validate: vi.fn(async () => {}),
      validateAndPrepare: vi.fn(async () => prepared),
    };
    const graphClient: Pick<GraphClient, 'getFileDownloadUrl' | 'downloadFile'> = {
      getFileDownloadUrl: vi.fn(async () => DOWNLOAD_URL),
      downloadFile: vi.fn(async () => dbBytes),
    };
    const onPreparedSnapshot = vi.fn();

    const failingCache: Pick<CacheStore, 'writeSnapshot'> = {
      writeSnapshot: vi.fn(async () => {
        throw new Error('IndexedDB write failed');
      }),
    };
    const serviceA = createCachedDatabaseSnapshotService(graphClient, failingCache, {
      snapshotValidator,
    });
    await expect(
      serviceA.downloadAndCacheSnapshot(
        DRIVE_ITEM_BINDING,
        createMetadata({}, dbBytes),
        undefined,
        undefined,
        {
          onPreparedSnapshot,
        },
      ),
    ).rejects.toMatchObject({ name: 'SnapshotCacheError' });
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(onPreparedSnapshot).not.toHaveBeenCalled();

    dispose.mockClear();
    const abortController = new AbortController();
    const abortingCache: Pick<CacheStore, 'writeSnapshot'> = {
      writeSnapshot: vi.fn(async () => {
        abortController.abort();
      }),
    };
    const serviceB = createCachedDatabaseSnapshotService(graphClient, abortingCache, {
      snapshotValidator,
    });
    await expect(
      serviceB.downloadAndCacheSnapshot(
        DRIVE_ITEM_BINDING,
        createMetadata({}, dbBytes),
        undefined,
        abortController.signal,
        { onPreparedSnapshot },
      ),
    ).rejects.toThrow();
    expect(dispose).toHaveBeenCalled();
    expect(onPreparedSnapshot).not.toHaveBeenCalled();
  });
});
