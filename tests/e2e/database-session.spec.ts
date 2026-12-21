import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import initSqlJs from 'sql.js';
import {
  appPath,
  expandSettingsSections,
  installMockAuthClient,
  installMockGraphClient,
  installMockCacheStore,
  installMockDbRuntime,
  installMockStartupNetworkState,
  installPersistedBinding,
  getDbRuntimeOpenCallCount,
  getCacheReadSnapshotCallCount,
  getGraphDownloadCallCount,
  getGraphMetadataCallCount,
} from './support/app-test-harness';

const buildRealConspectusSqliteBytes = async (
  accountName: string,
  extraSql = '',
): Promise<number[]> => {
  const sql = await initSqlJs({
    locateFile: (file) => path.resolve('node_modules/sql.js/dist', file),
  });
  const db = new sql.Database();
  db.exec(fs.readFileSync('docs/reference/conspectus-live-schema.sql', 'utf8'));
  db.exec(`INSERT INTO account_type VALUES (1, 'Income'), (2, 'Spendings'), (3, 'Standard');
    INSERT INTO account (account_id, name, ac_type_id) VALUES (1, 'Income', 1), (2, 'Spendings', 2), (3, '${accountName.replaceAll("'", "''")}', 3);
    INSERT INTO transfer_type VALUES (1, 'Expense'), (2, 'Income'), (3, 'Internal');
    ${extraSql}`);
  const bytes = Array.from(db.export());
  db.close();
  return bytes;
};

const readIndexedDbCacheEntry = async (
  page: import('@playwright/test').Page,
  driveId = 'drive-123',
  itemId = 'file-root-db',
) =>
  page.evaluate(
    async ({ dId, iId }) =>
      new Promise<{ eTag: string | null; sha256: string | null; byteLength: number | null }>(
        (resolve, reject) => {
          const req = indexedDB.open('conspectus-mobile-cache');
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction(['syncMetadata', 'databaseSnapshots'], 'readonly');
            const metaReq = tx.objectStore('syncMetadata').get([dId, iId]);
            const bytesReq = tx.objectStore('databaseSnapshots').get([dId, iId]);
            tx.oncomplete = () => {
              db.close();
              resolve({
                eTag: metaReq.result?.eTag ?? null,
                sha256: metaReq.result?.sha256 ?? null,
                byteLength: bytesReq.result?.dbBytes?.length ?? null,
              });
            };
            tx.onerror = () => {
              db.close();
              reject(tx.error);
            };
          };
        },
      ),
    { dId: driveId, iId: itemId },
  );

test('slow auth keeps the bootstrap placeholder until the database decision', async ({ page }) => {
  await installMockAuthClient(page, { startAuthenticated: true });
  await installMockGraphClient(page);
  await installMockCacheStore(page);
  await installMockDbRuntime(page, {
    accountRows: [{ accountId: 3, name: 'Bank', amountCents: 1000, accountTypeId: 3 }],
  });
  await installPersistedBinding(page);
  await installMockStartupNetworkState(page, true);
  await page.addInitScript(() => {
    const state = window as typeof window & {
      __CONSPECTUS_AUTH_CLIENT__: { initialize: () => Promise<void> };
      releaseAuth?: () => void;
    };
    const initialize = state.__CONSPECTUS_AUTH_CLIENT__.initialize;
    state.__CONSPECTUS_AUTH_CLIENT__.initialize = async () => {
      await new Promise<void>((resolve) => {
        state.releaseAuth = resolve;
      });
      await initialize();
    };
  });
  await page.goto(appPath('#/accounts'));
  await page.waitForFunction(() => 'releaseAuth' in window);
  await expect(page.getByTestId('loading-placeholder')).toBeVisible();
  await expect(page.getByTestId('route-accounts')).toHaveCount(0);
  await page.evaluate(() => (window as typeof window & { releaseAuth: () => void }).releaseAuth());
  await expect(page.getByText('Bank')).toBeVisible();
});

test('unchanged foreground checks keep the runtime, draft and cache bytes untouched', async ({
  page,
}) => {
  await installMockAuthClient(page, { startAuthenticated: true });
  await installMockGraphClient(page);
  await installMockCacheStore(page);
  await installMockDbRuntime(page, {
    forceAlwaysOpen: true,
    fromAccountOptionRows: [{ accountId: 3, name: 'Bank', amountCents: 1000, accountTypeId: 3 }],
    toAccountOptionRows: [{ accountId: 4, name: 'Card', amountCents: 0, accountTypeId: 3 }],
  });
  await installPersistedBinding(page);
  await installMockStartupNetworkState(page, true);
  await page.goto(appPath('#/add'));
  await page.getByTestId('add-transfer-name').fill('Keep my draft');
  await expect(page.locator('.toast')).toHaveCount(0);
  const opens = await getDbRuntimeOpenCallCount(page);
  const reads = await getCacheReadSnapshotCallCount(page);
  const metadata = await getGraphMetadataCallCount(page);
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(() => getGraphMetadataCallCount(page)).toBe(metadata + 1);
  await expect(page.getByTestId('startup-sync-progress')).toHaveCount(0);
  expect(await getDbRuntimeOpenCallCount(page)).toBe(opens);
  expect(await getCacheReadSnapshotCallCount(page)).toBe(reads);
  await expect(page.getByTestId('add-transfer-name')).toHaveValue('Keep my draft');
  await expect(page.locator('.toast')).toHaveCount(0);
});

test('cache write failure has targeted retry and preserves the selected binding', async ({
  page,
}) => {
  await installMockAuthClient(page, { startAuthenticated: true });
  await installMockGraphClient(page);
  await installMockCacheStore(page, { writeSnapshotErrorSequence: [true, false] });
  await installMockDbRuntime(page, {
    accountRows: [{ accountId: 3, name: 'Recovered bank', amountCents: 0, accountTypeId: 3 }],
  });
  await installPersistedBinding(page);
  await installMockStartupNetworkState(page, true);
  await page.goto(appPath('#/accounts'));
  await expect(page.getByTestId('database-recovery')).toContainText(
    'The local database cache is unavailable.',
  );
  await expect(page.getByText('Recovered bank')).toHaveCount(0);
  await page.getByRole('button', { name: 'Load from OneDrive again' }).click();
  await expect(page.getByText('Recovered bank')).toBeVisible();
});

test('cold online_unchanged startup verifies SHA-256 and opens SQLite without re-downloading', async ({
  context,
  page,
}) => {
  const bytes = await buildRealConspectusSqliteBytes('Hashed bank');
  await installMockAuthClient(page, { startAuthenticated: true });
  await installMockGraphClient(page, { metadataETag: '"etag-hash-1"', downloadBytes: bytes });
  await installPersistedBinding(page);
  await installMockStartupNetworkState(page, true);

  await page.goto(appPath('#/accounts'));
  await expect(page.getByText('Hashed bank')).toBeVisible();
  expect(await getGraphDownloadCallCount(page)).toBe(1);

  const cachedEntry = await readIndexedDbCacheEntry(page);
  expect(cachedEntry.eTag).toBe('"etag-hash-1"');
  expect(cachedEntry.sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(cachedEntry.byteLength).toBe(bytes.length);
  await page.close();

  const coldPage = await context.newPage();
  await installMockAuthClient(coldPage, { startAuthenticated: true });
  await installMockGraphClient(coldPage, { metadataETag: '"etag-hash-1"', downloadBytes: bytes });
  await installPersistedBinding(coldPage);
  await installMockStartupNetworkState(coldPage, true);

  await coldPage.goto(appPath('#/accounts'));
  await expect(coldPage.getByText('Hashed bank')).toBeVisible();
  expect(await getGraphDownloadCallCount(coldPage)).toBe(0);

  await expect
    .poll(() =>
      coldPage.evaluate(() =>
        performance
          .getEntriesByType('measure')
          .filter((entry) => entry.name.startsWith('conspectus:'))
          .map((entry) => entry.name),
      ),
    )
    .toEqual(
      expect.arrayContaining([
        'conspectus:auth',
        'conspectus:metadata',
        'conspectus:wasm',
        'conspectus:cache-read',
        'conspectus:validate',
        'conspectus:runtime-open',
        'conspectus:first-data-decision',
        'conspectus:first-data-frame',
      ]),
    );
});

test('recovers cleanly via fresh download when cached IndexedDB bytes are corrupted', async ({
  context,
  page,
}) => {
  const bytes = await buildRealConspectusSqliteBytes('Repaired bank');
  await installMockAuthClient(page, { startAuthenticated: true });
  await installMockGraphClient(page, { metadataETag: '"etag-corrupt-1"', downloadBytes: bytes });
  await installPersistedBinding(page);
  await installMockStartupNetworkState(page, true);

  await page.goto(appPath('#/accounts'));
  await expect(page.getByText('Repaired bank')).toBeVisible();

  // Simulate a bit-flip inside the cached database bytes in IndexedDB.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('conspectus-mobile-cache');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('databaseSnapshots', 'readwrite');
          const store = tx.objectStore('databaseSnapshots');
          const getReq = store.get(['drive-123', 'file-root-db']);
          getReq.onsuccess = () => {
            const record = getReq.result;
            const corrupted = new Uint8Array(record.dbBytes);
            corrupted[Math.floor(corrupted.length / 2)] ^= 0xff;
            store.put({ ...record, dbBytes: corrupted });
          };
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            reject(tx.error);
          };
        };
      }),
  );
  await page.close();

  const coldPage = await context.newPage();
  await installMockAuthClient(coldPage, { startAuthenticated: true });
  await installMockGraphClient(coldPage, {
    metadataETag: '"etag-corrupt-1"',
    downloadBytes: bytes,
  });
  await installPersistedBinding(coldPage);
  await installMockStartupNetworkState(coldPage, true);

  await coldPage.goto(appPath('#/accounts'));
  await expect(coldPage.getByText('Repaired bank')).toBeVisible();
  expect(await getGraphDownloadCallCount(coldPage)).toBe(1);
  const repaired = await readIndexedDbCacheEntry(coldPage);
  expect(repaired.sha256).toMatch(/^[0-9a-f]{64}$/);
});

test('loads legacy cached snapshots without sha256 via full SQL validation fallback', async ({
  context,
  page,
}) => {
  const bytes = await buildRealConspectusSqliteBytes('Legacy bank');
  await installMockAuthClient(page, { startAuthenticated: true });
  await installMockGraphClient(page, { metadataETag: '"etag-legacy-1"', downloadBytes: bytes });
  await installPersistedBinding(page);
  await installMockStartupNetworkState(page, true);

  await page.goto(appPath('#/accounts'));
  await expect(page.getByText('Legacy bank')).toBeVisible();

  // Strip sha256 from syncMetadata to simulate a pre-existing legacy cache entry.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('conspectus-mobile-cache');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('syncMetadata', 'readwrite');
          const store = tx.objectStore('syncMetadata');
          const getReq = store.get(['drive-123', 'file-root-db']);
          getReq.onsuccess = () => {
            const record = { ...getReq.result };
            delete record.sha256;
            store.put(record);
          };
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            reject(tx.error);
          };
        };
      }),
  );
  await page.close();

  const coldPage = await context.newPage();
  await installMockAuthClient(coldPage, { startAuthenticated: true });
  await installMockGraphClient(coldPage, { metadataETag: '"etag-legacy-1"', downloadBytes: bytes });
  await installPersistedBinding(coldPage);
  await installMockStartupNetworkState(coldPage, true);

  await coldPage.goto(appPath('#/accounts'));
  await expect(coldPage.getByText('Legacy bank')).toBeVisible();
  expect(await getGraphDownloadCallCount(coldPage)).toBe(0);
});

test('downloads and adopts updated online_changed snapshots into the runtime and cache', async ({
  context,
  page,
}) => {
  const oldBytes = await buildRealConspectusSqliteBytes('Old bank');
  const newBytes = await buildRealConspectusSqliteBytes('Updated bank');
  await installMockAuthClient(page, { startAuthenticated: true });
  await installMockGraphClient(page, { metadataETag: '"etag-v1"', downloadBytes: oldBytes });
  await installPersistedBinding(page);
  await installMockStartupNetworkState(page, true);

  await page.goto(appPath('#/accounts'));
  await expect(page.getByText('Old bank')).toBeVisible();
  await page.close();

  const coldPage = await context.newPage();
  await installMockAuthClient(coldPage, { startAuthenticated: true });
  await installMockGraphClient(coldPage, { metadataETag: '"etag-v2"', downloadBytes: newBytes });
  await installPersistedBinding(coldPage);
  await installMockStartupNetworkState(coldPage, true);

  await coldPage.goto(appPath('#/accounts'));
  await expect(coldPage.getByText('Updated bank')).toBeVisible();
  await expect(coldPage.getByText('Old bank')).toHaveCount(0);
  expect(await getGraphDownloadCallCount(coldPage)).toBe(1);
  const measureNames = await coldPage.evaluate(() =>
    performance
      .getEntriesByType('measure')
      .filter((entry) => entry.name.startsWith('conspectus:'))
      .map((entry) => entry.name),
  );
  expect(measureNames).toEqual(
    expect.arrayContaining(['conspectus:validate', 'conspectus:runtime-open']),
  );
  const updatedEntry = await readIndexedDbCacheEntry(coldPage);
  expect(updatedEntry.eTag).toBe('"etag-v2"');
  expect(updatedEntry.sha256).toMatch(/^[0-9a-f]{64}$/);
});

test('cancels and supersedes an in-flight download when the selected database binding changes', async ({
  page,
}) => {
  const initialSlowBytes = await buildRealConspectusSqliteBytes('Initial slow bank');
  const supersededBytes = await buildRealConspectusSqliteBytes('Superseded bank');
  const winnerBytes = await buildRealConspectusSqliteBytes('Winning bank');
  await installMockAuthClient(page, { startAuthenticated: true });
  await installMockGraphClient(page, { downloadBytes: winnerBytes });
  await installPersistedBinding(page, {
    driveId: 'drive-123',
    itemId: 'file-slow',
    name: 'slow.db',
    parentPath: '/',
  });
  await installMockStartupNetworkState(page, true);
  await page.addInitScript(
    ({ initialArr, supersededArr, winnerArr }) => {
      const graph = (
        window as typeof window & {
          __CONSPECTUS_GRAPH_CLIENT__: {
            listChildren: () => Promise<unknown[]>;
            getFileMetadata: (binding: { itemId: string }) => Promise<unknown>;
            getFileDownloadUrl: (binding: { itemId: string }) => Promise<string>;
            downloadFile: (
              url: string,
              onProgress?: (l: number, t: number | null) => void,
              signal?: AbortSignal,
            ) => Promise<Uint8Array>;
          };
          __slowDownloadStarted?: boolean;
          __slowDownloadAborted?: boolean;
        }
      ).__CONSPECTUS_GRAPH_CLIENT__;

      let slowDownloads = 0;
      graph.listChildren = async () => [
        {
          driveId: 'drive-123',
          itemId: 'file-winner',
          name: 'winner.db',
          parentPath: '/',
          kind: 'file',
        },
      ];
      graph.getFileMetadata = async (binding) => {
        if (binding.itemId === 'file-slow') {
          return {
            eTag: '"etag-slow-1"',
            sizeBytes: initialArr.length,
            lastModifiedDateTime: '2026-12-21T12:00:00Z',
            downloadUrl: 'https://download.example.com/file-slow',
          };
        }
        return {
          eTag: '"etag-winner"',
          sizeBytes: winnerArr.length,
          lastModifiedDateTime: '2026-12-21T12:00:00Z',
          downloadUrl: 'https://download.example.com/file-winner',
        };
      };
      graph.getFileDownloadUrl = async (binding) =>
        `https://download.example.com/${binding.itemId}`;
      graph.downloadFile = async (url, _onProgress, signal) => {
        if (url.endsWith('/file-slow')) {
          slowDownloads += 1;
          if (slowDownloads === 1) {
            return new Uint8Array(initialArr);
          }
          (window as typeof window & { __slowDownloadStarted?: boolean }).__slowDownloadStarted =
            true;
          await new Promise<void>((_resolve, reject) => {
            const onAbort = () => {
              (
                window as typeof window & { __slowDownloadAborted?: boolean }
              ).__slowDownloadAborted = true;
              reject(new DOMException('Aborted', 'AbortError'));
            };
            if (signal?.aborted) {
              onAbort();
              return;
            }
            signal?.addEventListener('abort', onAbort, { once: true });
          });
          return new Uint8Array(supersededArr);
        }
        return new Uint8Array(winnerArr);
      };
    },
    { initialArr: initialSlowBytes, supersededArr: supersededBytes, winnerArr: winnerBytes },
  );

  await page.goto(appPath('#/settings'));
  await expandSettingsSections(page);
  await expect(page.getByTestId('force-refresh-button')).toBeEnabled();
  await page.getByTestId('force-refresh-button').click();
  await page.waitForFunction(
    () => (window as typeof window & { __slowDownloadStarted?: boolean }).__slowDownloadStarted,
  );

  await page.getByRole('button', { name: 'Change DB file' }).click();
  await page.getByTestId('select-file-file-winner').click();

  await expect(page.getByTestId('selected-db-file-summary')).toContainText('winner.db');
  await expect(page.getByText('Downloaded the latest DB from OneDrive.').last()).toBeVisible();
  expect(
    await page.evaluate(
      () => (window as typeof window & { __slowDownloadAborted?: boolean }).__slowDownloadAborted,
    ),
  ).toBe(true);

  await page.getByRole('link', { name: 'Accounts' }).click();
  await expect(page.getByText('Winning bank')).toBeVisible();
  await expect(page.getByText('Superseded bank')).toHaveCount(0);
  await expect(page.getByText('Initial slow bank')).toHaveCount(0);
});
