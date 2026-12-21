// Verifies the startup freshness decision tree for online/offline cache usage and deterministic fallback states.
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createStartupFreshnessService } from './startupFreshnessService';
import { MissingFileRecoveryError } from './missingFileRecoveryService';

import type { CacheStore, CachedDatabaseSnapshot } from '@cache';
import { DbRuntimeError } from '@db';
import type { DriveItemBinding, GraphClient, GraphError, GraphFileMetadata } from '@graph';

const DRIVE_ITEM_BINDING: DriveItemBinding = {
  driveId: 'drive-123',
  itemId: 'item-456',
  name: 'conspectus.db',
  parentPath: '/Finance',
};

const RECOVERED_DRIVE_ITEM_BINDING: DriveItemBinding = {
  ...DRIVE_ITEM_BINDING,
  itemId: 'item-789',
};

const createSnapshot = (
  overrides: Partial<CachedDatabaseSnapshot> = {},
): CachedDatabaseSnapshot => ({
  binding: {
    ...DRIVE_ITEM_BINDING,
    ...(overrides.binding ?? {}),
  },
  metadata: {
    eTag: '"etag-1"',
    lastSyncAtIso: '2026-03-11T09:45:00.000Z',
    ...(overrides.metadata ?? {}),
  },
  dbBytes: overrides.dbBytes ?? Uint8Array.from([1, 2, 3, 4]),
});

const createMetadata = (overrides: Partial<GraphFileMetadata> = {}): GraphFileMetadata => ({
  eTag: '"etag-1"',
  sizeBytes: 2048,
  lastModifiedDateTime: '2026-03-11T10:15:00.000Z',
  ...overrides,
});

type AsyncOutcome<Result> = Result | GraphError | Error;

const isGraphErrorOutcome = (value: unknown): value is GraphError =>
  typeof value === 'object' &&
  value !== null &&
  'code' in value &&
  'message' in value &&
  typeof (value as { code?: unknown }).code === 'string' &&
  typeof (value as { message?: unknown }).message === 'string';

const createAsyncMock = <Result>(...outcomes: readonly AsyncOutcome<Result>[]) => {
  let callCount = 0;

  return vi.fn(async (): Promise<Result> => {
    const outcome =
      outcomes[Math.min(callCount, outcomes.length - 1)] ?? outcomes[outcomes.length - 1];
    callCount += 1;

    if (outcome === undefined) {
      throw new Error('No async outcome configured for the test mock.');
    }

    if (outcome instanceof Error || isGraphErrorOutcome(outcome)) {
      throw outcome;
    }

    return outcome as Result;
  });
};

const createGraphClient = (
  ...metadataOutcomes: readonly AsyncOutcome<GraphFileMetadata>[]
): Pick<GraphClient, 'getFileMetadata'> => ({
  getFileMetadata: createAsyncMock(...metadataOutcomes),
});

const createSnapshotService = (
  ...snapshotOutcomes: readonly AsyncOutcome<CachedDatabaseSnapshot>[]
) => ({
  downloadAndCacheSnapshot: createAsyncMock(...snapshotOutcomes),
});

const createCacheStore = (
  snapshot: CachedDatabaseSnapshot | null,
): Pick<CacheStore, 'readSnapshot'> => ({
  readSnapshot: vi.fn(async () => snapshot),
});

const createGraphError = (
  code: GraphError['code'],
  message: string,
  status?: number,
): GraphError => ({
  code,
  message,
  ...(status === undefined ? {} : { status }),
});

describe('startup freshness service', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('skips full SQL validation on online_unchanged when stored SHA-256 matches cached bytes', async () => {
    const dbBytes = Uint8Array.from([0x53, 0x51, 0x4c, 0x69, 0x74, 0x65, 1, 2, 3, 4]);
    const sha256 = createHash('sha256').update(dbBytes).digest('hex');
    const cachedSnapshot = createSnapshot({
      metadata: {
        eTag: '"etag-1"',
        lastSyncAtIso: '2026-03-11T09:45:00.000Z',
        sha256,
      },
      dbBytes,
    });
    const validateCachedSnapshot = vi.fn(async () => {});
    const validateAndPrepareCachedSnapshot = vi.fn(async () => ({
      snapshotBytes: cachedSnapshot.dbBytes,
      dispose: vi.fn(),
    }));
    const cache = {
      ...createCacheStore(cachedSnapshot),
      clearSnapshot: vi.fn(async () => {}),
    };
    const snapshots = createSnapshotService(createSnapshot());
    const service = createStartupFreshnessService(
      createGraphClient(createMetadata()),
      cache,
      snapshots,
      { validateCachedSnapshot, validateAndPrepareCachedSnapshot },
    );

    const decision = await service.resolve(DRIVE_ITEM_BINDING, true);
    expect(decision).toMatchObject({
      kind: 'ready',
      branch: 'online_unchanged',
      snapshot: cachedSnapshot,
    });
    expect(validateCachedSnapshot).not.toHaveBeenCalled();
    expect(validateAndPrepareCachedSnapshot).not.toHaveBeenCalled();
    expect(cache.clearSnapshot).not.toHaveBeenCalled();
    expect(snapshots.downloadAndCacheSnapshot).not.toHaveBeenCalled();
    expect(performance.getEntriesByName('conspectus:validate', 'measure')).toHaveLength(1);
  });

  it('clears cache and downloads fresh when cached bytes fail SHA-256 verification', async () => {
    const originalBytes = Uint8Array.from([1, 2, 3, 4]);
    const sha256 = createHash('sha256').update(originalBytes).digest('hex');
    const corruptedBytes = Uint8Array.from([1, 2, 99, 4]);
    const corruptedSnapshot = createSnapshot({
      metadata: {
        eTag: '"etag-1"',
        lastSyncAtIso: '2026-03-11T09:45:00.000Z',
        sha256,
      },
      dbBytes: corruptedBytes,
    });
    const freshSnapshot = createSnapshot({ dbBytes: originalBytes });
    const cache = {
      ...createCacheStore(corruptedSnapshot),
      clearSnapshot: vi.fn(async () => {}),
    };
    const snapshots = createSnapshotService(freshSnapshot);
    const validateCachedSnapshot = vi.fn(async () => {});
    const service = createStartupFreshnessService(
      createGraphClient(createMetadata()),
      cache,
      snapshots,
      { validateCachedSnapshot },
    );

    const decision = await service.resolve(DRIVE_ITEM_BINDING, true);
    expect(decision).toMatchObject({
      kind: 'ready',
      branch: 'online_changed',
      snapshot: freshSnapshot,
    });
    expect(validateCachedSnapshot).not.toHaveBeenCalled();
    expect(cache.clearSnapshot).toHaveBeenCalledWith(DRIVE_ITEM_BINDING);
    expect(snapshots.downloadAndCacheSnapshot).toHaveBeenCalledOnce();
  });

  it('clears cache and downloads fresh when stored SHA-256 is malformed or WebCrypto is unavailable', async () => {
    const malformedSnapshot = createSnapshot({
      metadata: {
        eTag: '"etag-1"',
        lastSyncAtIso: '2026-03-11T09:45:00.000Z',
        sha256: 'not-a-valid-sha256',
      },
    });
    const freshSnapshot = createSnapshot();
    const cache = {
      ...createCacheStore(malformedSnapshot),
      clearSnapshot: vi.fn(async () => {}),
    };
    const snapshots = createSnapshotService(freshSnapshot);
    const service = createStartupFreshnessService(
      createGraphClient(createMetadata()),
      cache,
      snapshots,
    );

    await expect(service.resolve(DRIVE_ITEM_BINDING, true)).resolves.toMatchObject({
      kind: 'ready',
      branch: 'online_changed',
    });
    expect(cache.clearSnapshot).toHaveBeenCalledWith(DRIVE_ITEM_BINDING);
    expect(snapshots.downloadAndCacheSnapshot).toHaveBeenCalledOnce();

    vi.stubGlobal('crypto', {});
    const hashedSnapshot = createSnapshot({
      metadata: {
        eTag: '"etag-1"',
        lastSyncAtIso: '2026-03-11T09:45:00.000Z',
        sha256: 'a'.repeat(64),
      },
    });
    const cacheNoCrypto = {
      ...createCacheStore(hashedSnapshot),
      clearSnapshot: vi.fn(async () => {}),
    };
    const snapshotsNoCrypto = createSnapshotService(freshSnapshot);
    const serviceNoCrypto = createStartupFreshnessService(
      createGraphClient(createMetadata()),
      cacheNoCrypto,
      snapshotsNoCrypto,
    );

    await expect(serviceNoCrypto.resolve(DRIVE_ITEM_BINDING, true)).resolves.toMatchObject({
      kind: 'ready',
      branch: 'online_changed',
    });
    expect(cacheNoCrypto.clearSnapshot).toHaveBeenCalledWith(DRIVE_ITEM_BINDING);
    expect(snapshotsNoCrypto.downloadAndCacheSnapshot).toHaveBeenCalledOnce();
  });

  it('falls back seamlessly to full validation for legacy cached entries without sha256', async () => {
    const legacySnapshot = createSnapshot();
    const dispose = vi.fn();
    const prepared = { snapshotBytes: legacySnapshot.dbBytes, dispose };
    const validateAndPrepareCachedSnapshot = vi.fn(async () => prepared);
    const onPreparedSnapshot = vi.fn();
    const cache = {
      ...createCacheStore(legacySnapshot),
      clearSnapshot: vi.fn(async () => {}),
    };
    const snapshots = createSnapshotService(createSnapshot());
    const service = createStartupFreshnessService(
      createGraphClient(createMetadata()),
      cache,
      snapshots,
      { validateAndPrepareCachedSnapshot },
    );

    const decision = await service.resolve(
      DRIVE_ITEM_BINDING,
      true,
      undefined,
      'reuse_if_current',
      {
        onPreparedSnapshot,
      },
    );
    expect(decision).toMatchObject({
      kind: 'ready',
      branch: 'online_unchanged',
      snapshot: legacySnapshot,
    });
    expect(validateAndPrepareCachedSnapshot).toHaveBeenCalledWith(
      legacySnapshot.dbBytes,
      undefined,
    );
    expect(onPreparedSnapshot).toHaveBeenCalledWith(prepared);
    expect(cache.clearSnapshot).not.toHaveBeenCalled();
    expect(snapshots.downloadAndCacheSnapshot).not.toHaveBeenCalled();
  });

  it('classifies db_runtime_init_failed as retryable db_runtime_open_failed instead of database_invalid', async () => {
    const snapshots = createSnapshotService(
      new DbRuntimeError('db_runtime_init_failed', 'Failed to load WASM'),
    );
    const service = createStartupFreshnessService(
      createGraphClient(createMetadata()),
      createCacheStore(null),
      snapshots,
    );

    await expect(service.resolve(DRIVE_ITEM_BINDING, true)).resolves.toMatchObject({
      kind: 'error',
      branch: 'db_runtime_open_failed',
      syncState: 'error',
      snapshot: null,
      failure: {
        code: 'db_runtime_init_failed',
      },
    });
  });

  it('preserves legacy cache and classifies db_runtime_init_failed without clearing or re-downloading', async () => {
    const legacySnapshot = createSnapshot();
    const cache = {
      ...createCacheStore(legacySnapshot),
      clearSnapshot: vi.fn(async () => {}),
    };
    const snapshots = createSnapshotService(createSnapshot());
    const service = createStartupFreshnessService(
      createGraphClient(createMetadata()),
      cache,
      snapshots,
      {
        validateAndPrepareCachedSnapshot: vi.fn(async () => {
          throw new DbRuntimeError('db_runtime_init_failed', 'Failed to load WASM');
        }),
      },
    );
    const onPreparedSnapshot = vi.fn();

    await expect(
      service.resolve(DRIVE_ITEM_BINDING, true, undefined, 'reuse_if_current', {
        onPreparedSnapshot,
      }),
    ).resolves.toMatchObject({
      kind: 'error',
      branch: 'db_runtime_open_failed',
      syncState: 'error',
      snapshot: null,
      failure: {
        code: 'db_runtime_init_failed',
      },
    });
    expect(onPreparedSnapshot).not.toHaveBeenCalled();
    expect(cache.clearSnapshot).not.toHaveBeenCalled();
    expect(snapshots.downloadAndCacheSnapshot).not.toHaveBeenCalled();
  });

  it('recovers a corrupt matching entry with a targeted clear and download', async () => {
    const cache = { ...createCacheStore(createSnapshot()), clearSnapshot: vi.fn(async () => {}) };
    const snapshots = createSnapshotService(createSnapshot());
    const service = createStartupFreshnessService(
      createGraphClient(createMetadata()),
      cache,
      snapshots,
      {
        validateCachedSnapshot: async () => {
          throw new Error('Invalid cached SQLite');
        },
      },
    );
    expect((await service.resolve(DRIVE_ITEM_BINDING, true)).kind).toBe('ready');
    expect(cache.clearSnapshot).toHaveBeenCalledWith(DRIVE_ITEM_BINDING);
    expect(snapshots.downloadAndCacheSnapshot).toHaveBeenCalledOnce();
  });
  it('uses metadata alone to skip stale cache bytes', async () => {
    const cache = {
      ...createCacheStore(createSnapshot()),
      readMetadata: vi.fn(async () => ({ eTag: 'old', lastSyncAtIso: '' })),
    };
    const service = createStartupFreshnessService(
      createGraphClient(createMetadata()),
      cache,
      createSnapshotService(createSnapshot()),
    );
    await service.resolve(DRIVE_ITEM_BINDING, true);
    expect(cache.readSnapshot).not.toHaveBeenCalled();
  });
  it('honors Retry-After before its bounded retry', async () => {
    const waitFor = vi.fn(async () => {});
    const service = createStartupFreshnessService(
      createGraphClient(
        { ...createGraphError('network_error', 'rate limited', 429), retryAfterMs: 5000 },
        createMetadata(),
      ),
      createCacheStore(createSnapshot()),
      createSnapshotService(createSnapshot()),
      { retry: { waitFor } },
    );
    await service.resolve(DRIVE_ITEM_BINDING, true);
    expect(waitFor).toHaveBeenCalledWith(5000);
  });
  it('force download bypasses even an unreadable cache', async () => {
    const cache = {
      readSnapshot: vi.fn(async () => {
        throw new Error('IndexedDB unavailable');
      }),
    };
    const snapshots = createSnapshotService(createSnapshot());
    const service = createStartupFreshnessService(
      createGraphClient(createMetadata()),
      cache,
      snapshots,
    );
    expect(
      (await service.resolve(DRIVE_ITEM_BINDING, true, undefined, 'force_download')).kind,
    ).toBe('ready');
    expect(cache.readSnapshot).not.toHaveBeenCalled();
    expect(snapshots.downloadAndCacheSnapshot).toHaveBeenCalledOnce();
  });
  it('skips startup freshness work when no binding is selected', async () => {
    const graphClient = createGraphClient(createMetadata());
    const cacheStore = createCacheStore(null);
    const snapshotService = createSnapshotService(createSnapshot());
    const service = createStartupFreshnessService(graphClient, cacheStore, snapshotService);

    await expect(service.resolve(null, true)).resolves.toEqual({
      kind: 'skipped',
      branch: 'no_binding',
      syncState: 'idle',
      snapshot: null,
      failure: null,
    });

    expect(cacheStore.readSnapshot).not.toHaveBeenCalled();
    expect(graphClient.getFileMetadata).not.toHaveBeenCalled();
    expect(snapshotService.downloadAndCacheSnapshot).not.toHaveBeenCalled();
  });

  it('fails fast while offline without reading a cached snapshot', async () => {
    const graphClient = createGraphClient(createMetadata());
    const cacheStore = createCacheStore(createSnapshot());
    const snapshotService = createSnapshotService(createSnapshot());
    const service = createStartupFreshnessService(graphClient, cacheStore, snapshotService);

    await expect(service.resolve(DRIVE_ITEM_BINDING, false)).resolves.toMatchObject({
      kind: 'error',
      branch: 'offline_unsupported',
      syncState: 'error',
      snapshot: null,
      failure: {
        code: 'offline_unsupported',
        message: 'Connection is required to load the database.',
      },
    });

    expect(cacheStore.readSnapshot).not.toHaveBeenCalled();
    expect(graphClient.getFileMetadata).not.toHaveBeenCalled();
    expect(snapshotService.downloadAndCacheSnapshot).not.toHaveBeenCalled();
  });

  it('continues verified sync with an exact-path replacement after the saved item ID returns 404', async () => {
    const metadata = createMetadata({ eTag: '"etag-recovered"' });
    const graphClient = createGraphClient(
      createGraphError('not_found', 'Old item ID not found.', 404),
      metadata,
    );
    const cacheStore = createCacheStore(null);
    const downloadedSnapshot = createSnapshot({
      binding: RECOVERED_DRIVE_ITEM_BINDING,
      metadata: {
        eTag: metadata.eTag,
        lastSyncAtIso: '2026-03-11T10:30:00.000Z',
      },
    });
    const snapshotService = createSnapshotService(downloadedSnapshot);
    const recover = vi.fn(async () => RECOVERED_DRIVE_ITEM_BINDING);
    const service = createStartupFreshnessService(graphClient, cacheStore, snapshotService, {
      missingFileRecovery: { recover },
    });

    await expect(service.resolve(DRIVE_ITEM_BINDING, true)).resolves.toEqual({
      kind: 'ready',
      branch: 'online_changed',
      syncState: 'synced',
      snapshot: downloadedSnapshot,
      failure: null,
      recoveredBinding: RECOVERED_DRIVE_ITEM_BINDING,
    });

    expect(recover).toHaveBeenCalledWith(DRIVE_ITEM_BINDING, undefined);
    expect(graphClient.getFileMetadata).toHaveBeenNthCalledWith(1, DRIVE_ITEM_BINDING, undefined);
    expect(graphClient.getFileMetadata).toHaveBeenNthCalledWith(
      2,
      RECOVERED_DRIVE_ITEM_BINDING,
      undefined,
    );
    expect(cacheStore.readSnapshot).toHaveBeenCalledWith(RECOVERED_DRIVE_ITEM_BINDING);
    expect(snapshotService.downloadAndCacheSnapshot).toHaveBeenCalledWith(
      RECOVERED_DRIVE_ITEM_BINDING,
      metadata,
      undefined,
      undefined,
    );
  });

  it('returns a distinct rebind-required decision when the exact saved path is missing', async () => {
    const graphClient = createGraphClient(
      createGraphError('not_found', 'Old item ID not found.', 404),
    );
    const cacheStore = createCacheStore(createSnapshot());
    const snapshotService = createSnapshotService(createSnapshot());
    const recover = vi.fn(async () => {
      throw new MissingFileRecoveryError('No file exists at the saved path.', {
        code: 'not_found',
      });
    });
    const service = createStartupFreshnessService(graphClient, cacheStore, snapshotService, {
      missingFileRecovery: { recover },
    });

    await expect(service.resolve(DRIVE_ITEM_BINDING, true)).resolves.toMatchObject({
      kind: 'error',
      branch: 'online_file_missing',
      syncState: 'error',
      snapshot: null,
      failure: {
        code: 'file_not_found',
      },
    });

    expect(cacheStore.readSnapshot).not.toHaveBeenCalled();
    expect(snapshotService.downloadAndCacheSnapshot).not.toHaveBeenCalled();
  });

  it('keeps transient path lookup failures in the normal retryable metadata error flow', async () => {
    const graphClient = createGraphClient(
      createGraphError('not_found', 'Old item ID not found.', 404),
    );
    const cacheStore = createCacheStore(null);
    const snapshotService = createSnapshotService(createSnapshot());
    const recover = vi.fn(async () => {
      throw createGraphError('network_error', 'Path lookup temporarily failed.', 503);
    });
    const service = createStartupFreshnessService(graphClient, cacheStore, snapshotService, {
      missingFileRecovery: { recover },
      retry: { maxAttempts: 1 },
    });

    await expect(service.resolve(DRIVE_ITEM_BINDING, true)).resolves.toMatchObject({
      kind: 'error',
      branch: 'online_metadata_failed',
      failure: {
        code: 'metadata_fetch_failed',
        cause: { code: 'network_error' },
      },
    });
  });

  it('reuses the cached snapshot when the OneDrive eTag is unchanged', async () => {
    const cachedSnapshot = createSnapshot({
      metadata: {
        eTag: '"etag-unchanged"',
        lastSyncAtIso: '2026-03-11T09:45:00.000Z',
      },
    });
    const graphClient = createGraphClient(createMetadata({ eTag: '"etag-unchanged"' }));
    const cacheStore = createCacheStore(cachedSnapshot);
    const snapshotService = createSnapshotService(createSnapshot());
    const service = createStartupFreshnessService(graphClient, cacheStore, snapshotService);

    await expect(service.resolve(DRIVE_ITEM_BINDING, true)).resolves.toEqual({
      kind: 'ready',
      branch: 'online_unchanged',
      syncState: 'synced',
      snapshot: cachedSnapshot,
      failure: null,
    });

    expect(snapshotService.downloadAndCacheSnapshot).not.toHaveBeenCalled();
  });

  it('forces a download when requested even if the OneDrive eTag is unchanged', async () => {
    const cachedSnapshot = createSnapshot({
      metadata: {
        eTag: '"etag-unchanged"',
        lastSyncAtIso: '2026-03-11T09:45:00.000Z',
      },
    });
    const metadata = createMetadata({ eTag: '"etag-unchanged"' });
    const downloadedSnapshot = createSnapshot({
      metadata: {
        eTag: '"etag-unchanged"',
        lastSyncAtIso: '2026-03-11T10:45:00.000Z',
      },
      dbBytes: Uint8Array.from([9, 8, 7, 6]),
    });
    const graphClient = createGraphClient(metadata);
    const cacheStore = createCacheStore(cachedSnapshot);
    const snapshotService = createSnapshotService(downloadedSnapshot);
    const service = createStartupFreshnessService(graphClient, cacheStore, snapshotService);

    await expect(
      service.resolve(DRIVE_ITEM_BINDING, true, undefined, 'force_download'),
    ).resolves.toEqual({
      kind: 'ready',
      branch: 'online_changed',
      syncState: 'synced',
      snapshot: downloadedSnapshot,
      failure: null,
    });

    expect(graphClient.getFileMetadata).toHaveBeenCalledTimes(1);
    expect(snapshotService.downloadAndCacheSnapshot).toHaveBeenCalledWith(
      DRIVE_ITEM_BINDING,
      metadata,
      undefined,
      undefined,
    );
  });

  it('reports a forced-download failure without returning the cached snapshot as success', async () => {
    const cachedSnapshot = createSnapshot({
      metadata: {
        eTag: '"etag-unchanged"',
        lastSyncAtIso: '2026-03-11T09:45:00.000Z',
      },
    });
    const graphClient = createGraphClient(createMetadata({ eTag: '"etag-unchanged"' }));
    const cacheStore = createCacheStore(cachedSnapshot);
    const snapshotService = createSnapshotService(new Error('Forced refresh download failed.'));
    const service = createStartupFreshnessService(graphClient, cacheStore, snapshotService);

    await expect(
      service.resolve(DRIVE_ITEM_BINDING, true, undefined, 'force_download'),
    ).resolves.toMatchObject({
      kind: 'error',
      branch: 'online_download_failed',
      syncState: 'error',
      snapshot: null,
      failure: {
        code: 'snapshot_download_failed',
        message: 'Forced refresh download failed.',
      },
    });
  });

  it('downloads and returns a fresh snapshot when the OneDrive eTag changed', async () => {
    const cachedSnapshot = createSnapshot({
      metadata: {
        eTag: '"etag-old"',
        lastSyncAtIso: '2026-03-10T18:30:00.000Z',
      },
    });
    const downloadedSnapshot = createSnapshot({
      metadata: {
        eTag: '"etag-new"',
        lastSyncAtIso: '2026-03-11T10:45:00.000Z',
      },
      dbBytes: Uint8Array.from([9, 8, 7, 6]),
    });
    const metadata = createMetadata({ eTag: '"etag-new"' });
    const graphClient = createGraphClient(metadata);
    const cacheStore = createCacheStore(cachedSnapshot);
    const snapshotService = createSnapshotService(downloadedSnapshot);
    const service = createStartupFreshnessService(graphClient, cacheStore, snapshotService);

    await expect(service.resolve(DRIVE_ITEM_BINDING, true)).resolves.toEqual({
      kind: 'ready',
      branch: 'online_changed',
      syncState: 'synced',
      snapshot: downloadedSnapshot,
      failure: null,
    });

    expect(snapshotService.downloadAndCacheSnapshot).toHaveBeenCalledWith(
      DRIVE_ITEM_BINDING,
      metadata,
      undefined,
      undefined,
    );
  });

  it('fails when metadata refresh fails online even if a cached snapshot exists', async () => {
    const cachedSnapshot = createSnapshot();
    const graphClient = createGraphClient(new Error('Graph metadata request failed.'));
    const cacheStore = createCacheStore(cachedSnapshot);
    const snapshotService = createSnapshotService(createSnapshot());
    const service = createStartupFreshnessService(graphClient, cacheStore, snapshotService);

    await expect(service.resolve(DRIVE_ITEM_BINDING, true)).resolves.toMatchObject({
      kind: 'error',
      branch: 'online_metadata_failed',
      syncState: 'error',
      snapshot: null,
      failure: {
        code: 'metadata_fetch_failed',
        message: 'Graph metadata request failed.',
      },
    });

    expect(snapshotService.downloadAndCacheSnapshot).not.toHaveBeenCalled();
  });

  it('fails when metadata refresh fails online and no cached snapshot exists', async () => {
    const graphClient = createGraphClient(new Error('Graph metadata request failed.'));
    const cacheStore = createCacheStore(null);
    const snapshotService = createSnapshotService(createSnapshot());
    const service = createStartupFreshnessService(graphClient, cacheStore, snapshotService);

    await expect(service.resolve(DRIVE_ITEM_BINDING, true)).resolves.toMatchObject({
      kind: 'error',
      branch: 'online_metadata_failed',
      syncState: 'error',
      snapshot: null,
      failure: {
        code: 'metadata_fetch_failed',
        message: 'Graph metadata request failed.',
      },
    });

    expect(snapshotService.downloadAndCacheSnapshot).not.toHaveBeenCalled();
  });

  it('surfaces a session-expired terminal error when metadata refresh fails with cached data', async () => {
    const cachedSnapshot = createSnapshot();
    const graphClient = createGraphClient(
      createGraphError(
        'unauthorized',
        'Authentication is required to access the selected OneDrive file.',
        401,
      ),
    );
    const cacheStore = createCacheStore(cachedSnapshot);
    const snapshotService = createSnapshotService(createSnapshot());
    const service = createStartupFreshnessService(graphClient, cacheStore, snapshotService);

    await expect(service.resolve(DRIVE_ITEM_BINDING, true)).resolves.toMatchObject({
      kind: 'error',
      branch: 'online_auth_expired',
      syncState: 'error',
      snapshot: null,
      failure: {
        code: 'auth_expired',
        message: 'Authentication is required to access the selected OneDrive file.',
        cause: {
          code: 'unauthorized',
          status: 401,
        },
      },
    });

    expect(snapshotService.downloadAndCacheSnapshot).not.toHaveBeenCalled();
  });

  it('surfaces a session-expired terminal error when metadata refresh fails with an auth error and no cached data exists', async () => {
    const graphClient = createGraphClient(
      createGraphError(
        'unauthorized',
        'Authentication is required to access the selected OneDrive file.',
        401,
      ),
    );
    const cacheStore = createCacheStore(null);
    const snapshotService = createSnapshotService(createSnapshot());
    const service = createStartupFreshnessService(graphClient, cacheStore, snapshotService);

    await expect(service.resolve(DRIVE_ITEM_BINDING, true)).resolves.toMatchObject({
      kind: 'error',
      branch: 'online_auth_expired',
      syncState: 'error',
      snapshot: null,
      failure: {
        code: 'auth_expired',
        message: 'Authentication is required to access the selected OneDrive file.',
        cause: {
          code: 'unauthorized',
          status: 401,
        },
      },
    });

    expect(snapshotService.downloadAndCacheSnapshot).not.toHaveBeenCalled();
  });

  it('fails when downloading a fresh snapshot fails even if a cached snapshot exists', async () => {
    const cachedSnapshot = createSnapshot({
      metadata: {
        eTag: '"etag-old"',
        lastSyncAtIso: '2026-03-10T18:30:00.000Z',
      },
    });
    const graphClient = createGraphClient(createMetadata({ eTag: '"etag-new"' }));
    const cacheStore = createCacheStore(cachedSnapshot);
    const snapshotService = createSnapshotService(new Error('Fresh snapshot download failed.'));
    const service = createStartupFreshnessService(graphClient, cacheStore, snapshotService);

    await expect(service.resolve(DRIVE_ITEM_BINDING, true)).resolves.toMatchObject({
      kind: 'error',
      branch: 'online_download_failed',
      syncState: 'error',
      snapshot: null,
      failure: {
        code: 'snapshot_download_failed',
        message: 'Fresh snapshot download failed.',
      },
    });
  });

  it('returns a session-expired error when download auth fails with cached data', async () => {
    const cachedSnapshot = createSnapshot({
      metadata: {
        eTag: '"etag-old"',
        lastSyncAtIso: '2026-03-10T18:30:00.000Z',
      },
    });
    const graphClient = createGraphClient(createMetadata({ eTag: '"etag-new"' }));
    const cacheStore = createCacheStore(cachedSnapshot);
    const snapshotService = createSnapshotService(
      createGraphError(
        'unauthorized',
        'Authentication is required to access the selected OneDrive file.',
        401,
      ),
    );
    const service = createStartupFreshnessService(graphClient, cacheStore, snapshotService);

    await expect(service.resolve(DRIVE_ITEM_BINDING, true)).resolves.toMatchObject({
      kind: 'error',
      branch: 'online_auth_expired',
      syncState: 'error',
      snapshot: null,
      failure: {
        code: 'auth_expired',
        message: 'Authentication is required to access the selected OneDrive file.',
        cause: {
          code: 'unauthorized',
          status: 401,
        },
      },
    });
  });

  it('returns a session-expired terminal error when downloading a fresh snapshot fails with an auth error and no cached data exists', async () => {
    const graphClient = createGraphClient(createMetadata({ eTag: '"etag-new"' }));
    const cacheStore = createCacheStore(null);
    const snapshotService = createSnapshotService(
      createGraphError(
        'unauthorized',
        'Authentication is required to access the selected OneDrive file.',
        401,
      ),
    );
    const service = createStartupFreshnessService(graphClient, cacheStore, snapshotService);

    await expect(service.resolve(DRIVE_ITEM_BINDING, true)).resolves.toMatchObject({
      kind: 'error',
      branch: 'online_auth_expired',
      syncState: 'error',
      snapshot: null,
      failure: {
        code: 'auth_expired',
        message: 'Authentication is required to access the selected OneDrive file.',
        cause: {
          code: 'unauthorized',
          status: 401,
        },
      },
    });
  });

  it('fails when downloading a fresh snapshot fails online and no cached snapshot exists', async () => {
    const graphClient = createGraphClient(createMetadata({ eTag: '"etag-new"' }));
    const cacheStore = createCacheStore(null);
    const snapshotService = createSnapshotService(new Error('Fresh snapshot download failed.'));
    const service = createStartupFreshnessService(graphClient, cacheStore, snapshotService);

    await expect(service.resolve(DRIVE_ITEM_BINDING, true)).resolves.toMatchObject({
      kind: 'error',
      branch: 'online_download_failed',
      syncState: 'error',
      snapshot: null,
      failure: {
        code: 'snapshot_download_failed',
        message: 'Fresh snapshot download failed.',
      },
    });
  });

  it('retries transient metadata failures with exponential backoff and eventually succeeds', async () => {
    const cachedSnapshot = createSnapshot();
    const graphClient = createGraphClient(
      createGraphError('network_error', 'Temporary metadata outage.', 503),
      createGraphError('network_error', 'Temporary metadata outage.', 503),
      createMetadata(),
    );
    const cacheStore = createCacheStore(cachedSnapshot);
    const snapshotService = createSnapshotService(createSnapshot());
    const waitFor = vi.fn(async () => {});
    const service = createStartupFreshnessService(graphClient, cacheStore, snapshotService, {
      retry: {
        waitFor,
      },
    });

    await expect(service.resolve(DRIVE_ITEM_BINDING, true)).resolves.toMatchObject({
      kind: 'ready',
      branch: 'online_unchanged',
      syncState: 'synced',
      snapshot: cachedSnapshot,
      failure: null,
    });

    expect(graphClient.getFileMetadata).toHaveBeenCalledTimes(3);
    expect(waitFor).toHaveBeenNthCalledWith(1, 250);
    expect(waitFor).toHaveBeenNthCalledWith(2, 500);
    expect(snapshotService.downloadAndCacheSnapshot).not.toHaveBeenCalled();
  });

  it('retries transient download failures and returns a fresh snapshot once OneDrive recovers', async () => {
    const cachedSnapshot = createSnapshot({
      metadata: {
        eTag: '"etag-old"',
        lastSyncAtIso: '2026-03-11T09:45:00.000Z',
      },
    });
    const downloadedSnapshot = createSnapshot({
      metadata: {
        eTag: '"etag-new"',
        lastSyncAtIso: '2026-03-11T10:45:00.000Z',
      },
      dbBytes: Uint8Array.from([8, 8, 8, 8]),
    });
    const graphClient = createGraphClient(createMetadata({ eTag: '"etag-new"' }));
    const cacheStore = createCacheStore(cachedSnapshot);
    const snapshotService = createSnapshotService(
      createGraphError('network_error', 'Temporary download outage.', 503),
      createGraphError('network_error', 'Temporary download outage.', 503),
      downloadedSnapshot,
    );
    const waitFor = vi.fn(async () => {});
    const service = createStartupFreshnessService(graphClient, cacheStore, snapshotService, {
      retry: {
        waitFor,
      },
    });

    await expect(service.resolve(DRIVE_ITEM_BINDING, true)).resolves.toMatchObject({
      kind: 'ready',
      branch: 'online_changed',
      syncState: 'synced',
      snapshot: downloadedSnapshot,
      failure: null,
    });

    expect(graphClient.getFileMetadata).toHaveBeenCalledTimes(1);
    expect(snapshotService.downloadAndCacheSnapshot).toHaveBeenCalledTimes(3);
    expect(waitFor).toHaveBeenNthCalledWith(1, 250);
    expect(waitFor).toHaveBeenNthCalledWith(2, 500);
  });

  it('returns an error after transient download failures exhaust retries with cached data', async () => {
    const cachedSnapshot = createSnapshot({
      metadata: {
        eTag: '"etag-old"',
        lastSyncAtIso: '2026-03-11T09:45:00.000Z',
      },
    });
    const graphClient = createGraphClient(createMetadata({ eTag: '"etag-new"' }));
    const cacheStore = createCacheStore(cachedSnapshot);
    const snapshotService = createSnapshotService(
      createGraphError('network_error', 'Temporary download outage.', 503),
      createGraphError('network_error', 'Temporary download outage.', 503),
      createGraphError('network_error', 'Temporary download outage.', 503),
    );
    const waitFor = vi.fn(async () => {});
    const service = createStartupFreshnessService(graphClient, cacheStore, snapshotService, {
      retry: {
        waitFor,
      },
    });

    await expect(service.resolve(DRIVE_ITEM_BINDING, true)).resolves.toMatchObject({
      kind: 'error',
      branch: 'online_download_failed',
      syncState: 'error',
      snapshot: null,
      failure: {
        code: 'snapshot_download_failed',
        message:
          'Unable to download the latest OneDrive database snapshot after 3 attempts because OneDrive or the network remained unavailable. Check your connection and try again.',
        cause: {
          code: 'network_error',
          status: 503,
        },
      },
    });

    expect(graphClient.getFileMetadata).toHaveBeenCalledTimes(1);
    expect(snapshotService.downloadAndCacheSnapshot).toHaveBeenCalledTimes(3);
    expect(waitFor.mock.calls).toEqual([[250], [500]]);
  });

  it('returns an actionable terminal error after transient download failures exhaust retries without cached data', async () => {
    const graphClient = createGraphClient(createMetadata({ eTag: '"etag-new"' }));
    const cacheStore = createCacheStore(null);
    const snapshotService = createSnapshotService(
      createGraphError('network_error', 'Temporary download outage.', 503),
      createGraphError('network_error', 'Temporary download outage.', 503),
      createGraphError('network_error', 'Temporary download outage.', 503),
    );
    const waitFor = vi.fn(async () => {});
    const service = createStartupFreshnessService(graphClient, cacheStore, snapshotService, {
      retry: {
        waitFor,
      },
    });

    await expect(service.resolve(DRIVE_ITEM_BINDING, true)).resolves.toMatchObject({
      kind: 'error',
      branch: 'online_download_failed',
      syncState: 'error',
      snapshot: null,
      failure: {
        code: 'snapshot_download_failed',
        message:
          'Unable to download the latest OneDrive database snapshot after 3 attempts because OneDrive or the network remained unavailable. Check your connection and try again.',
        cause: {
          code: 'network_error',
          status: 503,
        },
      },
    });

    expect(graphClient.getFileMetadata).toHaveBeenCalledTimes(1);
    expect(snapshotService.downloadAndCacheSnapshot).toHaveBeenCalledTimes(3);
    expect(waitFor.mock.calls).toEqual([[250], [500]]);
  });

  it('fails fast for non-retryable download errors without waiting for retries', async () => {
    const graphClient = createGraphClient(createMetadata({ eTag: '"etag-new"' }));
    const cacheStore = createCacheStore(null);
    const snapshotService = createSnapshotService(
      createGraphError(
        'forbidden',
        'The app does not have permission to download the selected OneDrive file.',
        403,
      ),
    );
    const waitFor = vi.fn(async () => {});
    const service = createStartupFreshnessService(graphClient, cacheStore, snapshotService, {
      retry: {
        waitFor,
      },
    });

    await expect(service.resolve(DRIVE_ITEM_BINDING, true)).resolves.toMatchObject({
      kind: 'error',
      branch: 'permission_denied',
      syncState: 'error',
      snapshot: null,
      failure: {
        code: 'permission_denied',
        message: 'The app does not have permission to download the selected OneDrive file.',
      },
    });

    expect(graphClient.getFileMetadata).toHaveBeenCalledTimes(1);
    expect(snapshotService.downloadAndCacheSnapshot).toHaveBeenCalledTimes(1);
    expect(waitFor).not.toHaveBeenCalled();
  });

  it('caps retry backoff delays and returns an actionable final message after transient metadata failures exhaust retries', async () => {
    const graphClient = createGraphClient(
      createGraphError('network_error', 'Temporary metadata outage.', 503),
      createGraphError('network_error', 'Temporary metadata outage.', 503),
      createGraphError('network_error', 'Temporary metadata outage.', 503),
      createGraphError('network_error', 'Temporary metadata outage.', 503),
      createGraphError('network_error', 'Temporary metadata outage.', 503),
    );
    const cacheStore = createCacheStore(null);
    const snapshotService = createSnapshotService(createSnapshot());
    const waitFor = vi.fn(async () => {});
    const service = createStartupFreshnessService(graphClient, cacheStore, snapshotService, {
      retry: {
        maxAttempts: 5,
        initialDelayMs: 200,
        maxDelayMs: 450,
        waitFor,
      },
    });

    await expect(service.resolve(DRIVE_ITEM_BINDING, true)).resolves.toMatchObject({
      kind: 'error',
      branch: 'online_metadata_failed',
      syncState: 'error',
      snapshot: null,
      failure: {
        code: 'metadata_fetch_failed',
        message:
          'Unable to refresh the selected OneDrive database metadata after 5 attempts because OneDrive or the network remained unavailable. Check your connection and try again.',
        cause: {
          code: 'network_error',
          status: 503,
        },
      },
    });

    expect(graphClient.getFileMetadata).toHaveBeenCalledTimes(5);
    expect(waitFor.mock.calls).toEqual([[200], [400], [450], [450]]);
    expect(snapshotService.downloadAndCacheSnapshot).not.toHaveBeenCalled();
  });

  it('returns an error after transient metadata failures exhaust retries with cached data', async () => {
    const cachedSnapshot = createSnapshot();
    const graphClient = createGraphClient(
      createGraphError('network_error', 'Temporary metadata outage.', 503),
      createGraphError('network_error', 'Temporary metadata outage.', 503),
      createGraphError('network_error', 'Temporary metadata outage.', 503),
    );
    const cacheStore = createCacheStore(cachedSnapshot);
    const snapshotService = createSnapshotService(createSnapshot());
    const waitFor = vi.fn(async () => {});
    const service = createStartupFreshnessService(graphClient, cacheStore, snapshotService, {
      retry: {
        waitFor,
      },
    });

    await expect(service.resolve(DRIVE_ITEM_BINDING, true)).resolves.toMatchObject({
      kind: 'error',
      branch: 'online_metadata_failed',
      syncState: 'error',
      snapshot: null,
      failure: {
        code: 'metadata_fetch_failed',
        message:
          'Unable to refresh the selected OneDrive database metadata after 3 attempts because OneDrive or the network remained unavailable. Check your connection and try again.',
        cause: {
          code: 'network_error',
          status: 503,
        },
      },
    });

    expect(graphClient.getFileMetadata).toHaveBeenCalledTimes(3);
    expect(waitFor.mock.calls).toEqual([[250], [500]]);
    expect(snapshotService.downloadAndCacheSnapshot).not.toHaveBeenCalled();
  });

  it('fails fast for non-retryable metadata errors without waiting for retries', async () => {
    const graphClient = createGraphClient(
      createGraphError(
        'forbidden',
        'The app does not have permission to access the selected OneDrive file.',
        403,
      ),
    );
    const cacheStore = createCacheStore(null);
    const snapshotService = createSnapshotService(createSnapshot());
    const waitFor = vi.fn(async () => {});
    const service = createStartupFreshnessService(graphClient, cacheStore, snapshotService, {
      retry: {
        waitFor,
      },
    });

    await expect(service.resolve(DRIVE_ITEM_BINDING, true)).resolves.toMatchObject({
      kind: 'error',
      branch: 'permission_denied',
      syncState: 'error',
      snapshot: null,
      failure: {
        code: 'permission_denied',
        message: 'The app does not have permission to access the selected OneDrive file.',
      },
    });

    expect(graphClient.getFileMetadata).toHaveBeenCalledTimes(1);
    expect(waitFor).not.toHaveBeenCalled();
    expect(snapshotService.downloadAndCacheSnapshot).not.toHaveBeenCalled();
  });
});
