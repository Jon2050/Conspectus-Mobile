// Holds validated sql.js Database instances privately for single-open runtime adoption.
import type { Database } from 'sql.js';

import type { SqlJsLoader } from './sqlJsLoader';
import type { PreparedSqliteSnapshot } from './types';

interface PreparedDatabaseEntry {
  database: Database | null;
  readonly snapshotBytes: Uint8Array;
  readonly sqlJsLoader: SqlJsLoader;
}

const preparedEntries = new WeakMap<PreparedSqliteSnapshot, PreparedDatabaseEntry>();

export const createPreparedSqliteSnapshot = (
  snapshotBytes: Uint8Array,
  database: Database,
  sqlJsLoader: SqlJsLoader,
): PreparedSqliteSnapshot => {
  const entry: PreparedDatabaseEntry = {
    database,
    snapshotBytes,
    sqlJsLoader,
  };
  const handle: PreparedSqliteSnapshot = {
    snapshotBytes,
    dispose(): void {
      if (entry.database !== null) {
        entry.database.close();
        entry.database = null;
      }
    },
  };
  preparedEntries.set(handle, entry);
  return handle;
};

export const consumePreparedSqliteDatabase = (
  handle: PreparedSqliteSnapshot,
  expectedBytes: Uint8Array,
  expectedLoader: SqlJsLoader,
): Database | null => {
  const entry = preparedEntries.get(handle);
  if (
    entry === undefined ||
    entry.database === null ||
    entry.snapshotBytes !== expectedBytes ||
    entry.sqlJsLoader !== expectedLoader
  ) {
    return null;
  }

  const database = entry.database;
  entry.database = null;
  return database;
};
