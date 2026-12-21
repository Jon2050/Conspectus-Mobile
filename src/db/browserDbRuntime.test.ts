// Verifies browser DB runtime open/close lifecycle, pragma setup, and deterministic failure normalization.
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Database, SqlJsStatic } from 'sql.js';

import {
  appBrowserDbRuntime,
  createBrowserDbRuntime,
  resolveAppBrowserDbRuntime,
} from './browserDbRuntime';
import { DbRuntimeError } from './dbRuntimeErrors';
import { prepareValidatedSqliteSnapshot } from './snapshotValidation';
import { createSqlJsLoader } from './sqlJsLoader';

const resolveNodeWasmPath = (): string =>
  path.resolve(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm');

const createNodeSqlJsRuntimeLoader = () =>
  createSqlJsLoader({
    resolveWasmAssetUrl: resolveNodeWasmPath,
  });

const createFixtureSnapshotBytes = async (label: string): Promise<Uint8Array> => {
  const sqlJsRuntime: SqlJsStatic = await createNodeSqlJsRuntimeLoader().load();
  const database = new sqlJsRuntime.Database();

  database.exec(`
    CREATE TABLE sample (
      sample_id INTEGER PRIMARY KEY,
      label TEXT NOT NULL
    );
  `);
  database.run('INSERT INTO sample (label) VALUES (?);', [label]);

  const bytes = database.export();
  database.close();
  return bytes;
};

const createDeferred = <Value>() => {
  let resolve: (value: Value) => void = () => {};
  const promise = new Promise<Value>((resolvePromise) => {
    resolve = resolvePromise;
  });

  return {
    promise,
    resolve,
  };
};

describe('browser db runtime', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('opens valid SQLite snapshot bytes and applies required startup pragmas', async () => {
    const runtime = createBrowserDbRuntime(createNodeSqlJsRuntimeLoader());
    const snapshotBytes = await createFixtureSnapshotBytes('alpha');

    await runtime.open(snapshotBytes);

    const pragmaResult = runtime.exec('PRAGMA foreign_keys;');
    const sampleRows = runtime.exec('SELECT label FROM sample ORDER BY sample_id ASC;');

    expect(pragmaResult[0]?.values).toEqual([[1]]);
    expect(sampleRows[0]?.values).toEqual([['alpha']]);
    expect(runtime.exportBytes().length).toBeGreaterThan(0);
  });

  it('restores foreign keys even when export throws after reopening the sql.js connection', async () => {
    const sql = await createNodeSqlJsRuntimeLoader().load();
    const runtime = createBrowserDbRuntime({ load: async () => sql });
    await runtime.open(await createFixtureSnapshotBytes('export failure'));
    const originalExport = sql.Database.prototype.export;
    const spy = vi.spyOn(sql.Database.prototype, 'export').mockImplementationOnce(function (
      this: Database,
    ) {
      originalExport.call(this);
      throw new Error('Injected export failure after reopen');
    });
    try {
      expect(() => runtime.exportBytes()).toThrow(
        expect.objectContaining({ code: 'db_export_failed' }),
      );
      expect(runtime.exec('PRAGMA foreign_keys;')[0]?.values).toEqual([[1]]);
    } finally {
      spy.mockRestore();
      runtime.close();
    }
  });

  it('closes the runtime if required pragmas cannot be restored after export', async () => {
    const sql = await createNodeSqlJsRuntimeLoader().load();
    const runtime = createBrowserDbRuntime({ load: async () => sql });
    await runtime.open(await createFixtureSnapshotBytes('pragma failure'));
    const generation = runtime.getGeneration?.();
    const originalExec = sql.Database.prototype.exec;
    const spy = vi.spyOn(sql.Database.prototype, 'exec').mockImplementation(function (
      this: Database,
      statement,
      params,
    ) {
      if (statement === 'PRAGMA foreign_keys = ON;') throw new Error('Injected pragma failure');
      return originalExec.call(this, statement, params);
    });
    try {
      expect(() => runtime.exportBytes()).toThrow(
        expect.objectContaining({ code: 'db_pragma_failed' }),
      );
      expect(runtime.isOpen()).toBe(false);
      expect(runtime.getGeneration?.()).not.toBe(generation);
    } finally {
      spy.mockRestore();
      runtime.close();
    }
  });

  it('closes old state before reopening with new snapshot bytes', async () => {
    const runtime = createBrowserDbRuntime(createNodeSqlJsRuntimeLoader());
    const firstBytes = await createFixtureSnapshotBytes('first');
    const secondBytes = await createFixtureSnapshotBytes('second');

    await runtime.open(firstBytes);
    expect(runtime.exec('SELECT label FROM sample ORDER BY sample_id ASC;')[0]?.values).toEqual([
      ['first'],
    ]);

    await runtime.open(secondBytes);
    expect(runtime.exec('SELECT label FROM sample ORDER BY sample_id ASC;')[0]?.values).toEqual([
      ['second'],
    ]);
  });

  it('throws deterministic errors when exporting or querying while closed', () => {
    const runtime = createBrowserDbRuntime(createNodeSqlJsRuntimeLoader());
    try {
      runtime.exportBytes();
      throw new Error('Expected exportBytes() to throw when runtime is closed.');
    } catch (error) {
      expect(error).toBeInstanceOf(DbRuntimeError);
      expect((error as DbRuntimeError).code).toBe('db_not_open');
    }

    try {
      runtime.exec('SELECT 1;');
      throw new Error('Expected exec() to throw when runtime is closed.');
    } catch (error) {
      expect(error).toBeInstanceOf(DbRuntimeError);
      expect((error as DbRuntimeError).code).toBe('db_not_open');
    }
  });

  it('normalizes invalid snapshot bytes as deterministic open failures', async () => {
    const runtime = createBrowserDbRuntime(createNodeSqlJsRuntimeLoader());

    await expect(runtime.open(Uint8Array.from([1, 2, 3]))).rejects.toMatchObject({
      name: 'DbRuntimeError',
      code: 'db_open_failed',
    });
  });

  it('normalizes sql.js initialization failures as deterministic runtime init failures', async () => {
    const runtime = createBrowserDbRuntime({
      load: async () => {
        throw new Error('sql.js init failed');
      },
    });

    const snapshotBytes = await createFixtureSnapshotBytes('alpha');

    await expect(runtime.open(snapshotBytes)).rejects.toMatchObject({
      name: 'DbRuntimeError',
      code: 'db_runtime_init_failed',
    });
  });

  it('skips applying a DB open operation when the supersession guard is no longer current', async () => {
    const snapshotBytes = await createFixtureSnapshotBytes('alpha');
    const deferredSqlJsRuntime = createDeferred<SqlJsStatic>();
    const runtime = createBrowserDbRuntime({
      load: async () => deferredSqlJsRuntime.promise,
    });
    let operationIsCurrent = true;

    const openPromise = runtime.open(snapshotBytes, {
      canApply: () => operationIsCurrent,
    });

    operationIsCurrent = false;
    deferredSqlJsRuntime.resolve(await createNodeSqlJsRuntimeLoader().load());
    await openPromise;

    expect(runtime.isOpen()).toBe(false);
  });

  it('keeps the current database when a replacement open is superseded after validation', async () => {
    const runtime = createBrowserDbRuntime(createNodeSqlJsRuntimeLoader());
    const firstBytes = await createFixtureSnapshotBytes('current');
    const secondBytes = await createFixtureSnapshotBytes('stale-replacement');
    let canApplyCalls = 0;

    await runtime.open(firstBytes);
    await runtime.open(secondBytes, {
      canApply: () => {
        canApplyCalls += 1;
        return canApplyCalls < 3;
      },
    });

    expect(runtime.exec('SELECT label FROM sample ORDER BY sample_id ASC;')[0]?.values).toEqual([
      ['current'],
    ]);
  });

  it('keeps the current database when a replacement snapshot fails to open', async () => {
    const runtime = createBrowserDbRuntime(createNodeSqlJsRuntimeLoader());
    const firstBytes = await createFixtureSnapshotBytes('current');
    const invalidSqliteBytes = Uint8Array.from([1, 2, 3]);

    await runtime.open(firstBytes);
    await expect(runtime.open(invalidSqliteBytes)).rejects.toMatchObject({
      name: 'DbRuntimeError',
      code: 'db_open_failed',
    });

    expect(runtime.exec('SELECT label FROM sample ORDER BY sample_id ASC;')[0]?.values).toEqual([
      ['current'],
    ]);
  });

  it('returns the shared app DB runtime outside localhost test overrides', () => {
    vi.stubGlobal('window', {
      location: {
        hostname: 'example.com',
      },
    });

    expect(resolveAppBrowserDbRuntime()).toBe(appBrowserDbRuntime);
  });

  it('uses the localhost override runtime when a valid test override is present', () => {
    const overrideRuntime = createBrowserDbRuntime(createNodeSqlJsRuntimeLoader());

    vi.stubGlobal('window', {
      location: {
        hostname: 'localhost',
      },
      __CONSPECTUS_APP_DB_RUNTIME__: overrideRuntime,
    });

    expect(resolveAppBrowserDbRuntime()).toBe(overrideRuntime);
  });

  it('leaves an unapplied prepared snapshot unconsumed for caller disposal and falls back safely after adoption', async () => {
    const fs = await import('node:fs');
    const loader = createNodeSqlJsRuntimeLoader();
    const sql = await loader.load();
    const db = new sql.Database();
    db.exec(fs.readFileSync('docs/reference/conspectus-live-schema.sql', 'utf8'));
    db.exec(`
      INSERT INTO account_type VALUES (1, 'Income'), (2, 'Spendings'), (3, 'Standard');
      INSERT INTO account (account_id, name, ac_type_id) VALUES (1, 'Income', 1), (2, 'Spendings', 2), (3, 'Checking', 3);
      INSERT INTO transfer_type VALUES (1, 'Expense'), (2, 'Income'), (3, 'Internal');
    `);
    const validBytes = db.export();
    db.close();

    const runtime = createBrowserDbRuntime(loader);
    const firstBytes = await createFixtureSnapshotBytes('existing');
    await runtime.open(firstBytes);

    const prepared = await prepareValidatedSqliteSnapshot(validBytes, loader);
    const closeSpy = vi.spyOn(sql.Database.prototype, 'close');
    try {
      await runtime.open(validBytes, {
        preparedSnapshot: prepared,
        canApply: () => false,
      });
      expect(runtime.exec('SELECT label FROM sample ORDER BY sample_id ASC;')[0]?.values).toEqual([
        ['existing'],
      ]);

      prepared.dispose();
      expect(closeSpy).toHaveBeenCalledTimes(1);

      const secondPrepared = await prepareValidatedSqliteSnapshot(validBytes, loader);
      await runtime.open(validBytes, { preparedSnapshot: secondPrepared });
      expect(runtime.exec('SELECT name FROM account WHERE account_id = 3;')[0]?.values).toEqual([
        ['Checking'],
      ]);

      // Consumed handle cannot be reused; second open parses fresh bytes without closing or corrupting runtime.
      await expect(
        runtime.open(validBytes, { preparedSnapshot: secondPrepared }),
      ).resolves.toBeUndefined();
      expect(runtime.isOpen()).toBe(true);
      expect(runtime.exec('SELECT name FROM account WHERE account_id = 3;')[0]?.values).toEqual([
        ['Checking'],
      ]);
    } finally {
      closeSpy.mockRestore();
      runtime.close();
    }
  });
});
