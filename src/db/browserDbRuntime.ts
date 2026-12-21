// Implements the browser-side SQLite open/close lifecycle over cached snapshot bytes.
import type { BindParams, Database, QueryExecResult, SqlJsStatic } from 'sql.js';

import { DbRuntimeError, toDbRuntimeError } from './dbRuntimeErrors';
import { consumePreparedSqliteDatabase } from './preparedSqliteSnapshot';
import { hasSqliteHeader } from './sqliteFileSignature';
import { appSqlJsLoader, type SqlJsLoader } from './sqlJsLoader';
import type { BrowserDbRuntime, BrowserDbRuntimeOpenOptions } from './types';

const FOREIGN_KEYS_PRAGMA_VALUE = 1;

export const applyRequiredPragmas = (database: Database): void => {
  try {
    database.exec('PRAGMA foreign_keys = ON;');
    const pragmaResult = database.exec('PRAGMA foreign_keys;');
    const pragmaValue = pragmaResult[0]?.values[0]?.[0];

    if (pragmaValue !== FOREIGN_KEYS_PRAGMA_VALUE) {
      throw new Error(
        `Expected PRAGMA foreign_keys=${FOREIGN_KEYS_PRAGMA_VALUE} but got ${String(pragmaValue)}.`,
      );
    }
  } catch (error) {
    throw toDbRuntimeError(
      error,
      'db_pragma_failed',
      'Failed to apply required SQLite pragmas after opening the database snapshot.',
    );
  }
};

declare global {
  interface Window {
    __CONSPECTUS_APP_DB_RUNTIME__?: BrowserDbRuntime;
  }
}

const isLocalDbRuntimeMockHost = (): boolean => {
  if (typeof window === 'undefined') {
    return false;
  }

  return window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost';
};

const isBrowserDbRuntime = (value: unknown): value is BrowserDbRuntime => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const candidate = value as Partial<BrowserDbRuntime>;
  return (
    typeof candidate.open === 'function' &&
    typeof candidate.close === 'function' &&
    typeof candidate.isOpen === 'function' &&
    typeof candidate.exec === 'function' &&
    typeof candidate.exportBytes === 'function'
  );
};

export const assertSqliteSnapshotBytes = (snapshotBytes: Uint8Array): void => {
  if (snapshotBytes.length === 0) {
    throw new DbRuntimeError(
      'db_open_failed',
      'The cached SQLite snapshot payload was empty and could not be opened.',
    );
  }

  if (!hasSqliteHeader(snapshotBytes)) {
    throw new DbRuntimeError(
      'db_open_failed',
      'The cached SQLite snapshot payload is not a valid SQLite database file.',
    );
  }
};

export const createBrowserDbRuntime = (
  sqlJsLoader: SqlJsLoader = appSqlJsLoader,
): BrowserDbRuntime => {
  let sqlJsRuntime: SqlJsStatic | null = null;
  let database: Database | null = null;
  let generation = 0;

  const requireOpenDatabase = (): Database => {
    if (database === null) {
      throw new DbRuntimeError(
        'db_not_open',
        'SQLite runtime is not open yet. Open a snapshot before running queries.',
      );
    }

    return database;
  };

  return {
    async open(
      snapshotBytes: Uint8Array,
      options: BrowserDbRuntimeOpenOptions = {},
    ): Promise<void> {
      if (options.canApply !== undefined && !options.canApply()) {
        return;
      }

      assertSqliteSnapshotBytes(snapshotBytes);

      let nextDatabase: Database | null =
        options.preparedSnapshot === undefined
          ? null
          : consumePreparedSqliteDatabase(options.preparedSnapshot, snapshotBytes, sqlJsLoader);

      if (nextDatabase === null && sqlJsRuntime === null) {
        try {
          sqlJsRuntime = await sqlJsLoader.load();
        } catch (error) {
          throw toDbRuntimeError(
            error,
            'db_runtime_init_failed',
            'Failed to initialize the local SQLite runtime.',
          );
        }
      }

      if (options.canApply !== undefined && !options.canApply()) {
        nextDatabase?.close();
        return;
      }

      try {
        if (nextDatabase === null) {
          if (sqlJsRuntime === null) {
            throw new Error('SQLite runtime was not initialized.');
          }
          nextDatabase = new sqlJsRuntime.Database(snapshotBytes);
        }
        // Re-verify required connection PRAGMAs on adoption as defense-in-depth.
        applyRequiredPragmas(nextDatabase);

        if (options.canApply !== undefined && !options.canApply()) {
          nextDatabase.close();
          return;
        }

        const previousDatabase = database;
        database = nextDatabase;
        generation += 1;
        nextDatabase = null;
        previousDatabase?.close();
      } catch (error) {
        nextDatabase?.close();

        if (error instanceof DbRuntimeError) {
          throw error;
        }

        throw toDbRuntimeError(
          error,
          'db_open_failed',
          'Failed to open the cached SQLite snapshot in the browser runtime.',
        );
      }
    },

    close(): void {
      if (database !== null) {
        database.close();
        database = null;
        generation += 1;
      }
    },

    isOpen(): boolean {
      return database !== null;
    },

    getGeneration: () => generation,

    exec(sql: string, params?: BindParams): readonly QueryExecResult[] {
      try {
        return requireOpenDatabase().exec(sql, params);
      } catch (error) {
        if (error instanceof DbRuntimeError) {
          throw error;
        }

        throw toDbRuntimeError(error, 'db_query_failed');
      }
    },

    exportBytes(): Uint8Array {
      try {
        const current = requireOpenDatabase();
        let exportedBytes: Uint8Array | undefined;
        let exportFailure: unknown;
        try {
          exportedBytes = current.export();
        } catch (error) {
          exportFailure = error;
        }
        // sql.js reopens its connection during export, including some failure paths.
        try {
          applyRequiredPragmas(current);
        } catch (error) {
          current.close();
          database = null;
          generation += 1;
          throw error;
        }
        if (exportedBytes === undefined) throw exportFailure;
        return exportedBytes;
      } catch (error) {
        if (error instanceof DbRuntimeError) {
          throw error;
        }

        throw toDbRuntimeError(error, 'db_export_failed');
      }
    },
  };
};

export const appBrowserDbRuntime = createBrowserDbRuntime();

export const resolveAppBrowserDbRuntime = (): BrowserDbRuntime => {
  if (isLocalDbRuntimeMockHost() && isBrowserDbRuntime(window.__CONSPECTUS_APP_DB_RUNTIME__)) {
    return window.__CONSPECTUS_APP_DB_RUNTIME__;
  }

  return appBrowserDbRuntime;
};
