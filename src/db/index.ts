// Exposes the public DB runtime contract and typed entities for read/write services.
export type { BindParams, QueryExecResult, SqlValue } from 'sql.js';
export {
  PRIMARY_INCOME_ACCOUNT_TYPE_ID,
  PRIMARY_SPENDINGS_ACCOUNT_TYPE_ID,
  TRANSFER_TYPE_STD_EXPENSE,
  TRANSFER_TYPE_STD_EARNING,
  TRANSFER_TYPE_INTERN_TRANSFER,
  type AccountRecord,
  type BrowserDbRuntime,
  type BrowserDbRuntimeOpenOptions,
  type CategoryGroupRecord,
  type CategoryRecord,
  type CreateTransferInput,
  type CreateTransferBatchResult,
  type CreateTransferResult,
  type PreparedSqliteSnapshot,
  type TransferRecord,
} from './types';
export {
  appAccountQueryService,
  createAccountQueryService,
  type AccountQueryService,
} from './accountQueryService';
export {
  appTransferMonthQueryService,
  createTransferMonthQueryService,
  getEpochDayMonthBounds,
  type EpochDayMonthBounds,
  type TransferMonthQueryService,
} from './transferMonthQueryService';
export {
  appCategoryQueryService,
  createCategoryQueryService,
  type CategoryQueryService,
} from './categoryQueryService';
export {
  appCategoryGroupQueryService,
  createCategoryGroupQueryService,
  type CategoryGroupQueryService,
} from './categoryGroupQueryService';
export {
  appTransferWriteService,
  createTransferWriteService,
  type TransferWriteService,
} from './transferWriteService';
export {
  appBrowserDbRuntime,
  createBrowserDbRuntime,
  resolveAppBrowserDbRuntime,
} from './browserDbRuntime';
export { hasSqliteHeader, SQLITE_DATABASE_HEADER } from './sqliteFileSignature';
export {
  DbRuntimeError,
  isDbRuntimeError,
  toDbRuntimeError,
  type DbRuntimeErrorCode,
} from './dbRuntimeErrors';
export { appSqlJsLoader, createSqlJsLoader, type SqlJsLoader } from './sqlJsLoader';
export {
  createPreparedSqliteSnapshotValidator,
  createSqliteSnapshotValidator,
  prepareValidatedSqliteSnapshot,
  validateOpenedConspectusDatabase,
  type CachedDatabaseSnapshotValidator,
} from './snapshotValidation';
export {
  appTransferMutationService,
  createTransferMutationService,
  type TransferMutationService,
} from './transferMutationService';
