# `src/db`

Responsibility:

- Own SQLite/sql.js WASM runtime loading and database open/close lifecycle in the browser.
- Implement read queries and write transactions.
- Export updated database bytes for upload.

Dependency boundaries:

- May depend on `@shared`.
- Must not depend on `@features`.

Expected public interfaces (`src/db/index.ts`):

- `createSqlJsLoader` and `appSqlJsLoader`: cached sql.js runtime loader with Vite WASM asset resolution.
- `createBrowserDbRuntime` and `appBrowserDbRuntime`: open/close/exec/export lifecycle over snapshot bytes.
  Export restores and verifies required connection PRAGMAs even when export fails. Failed pragma
  restoration closes the runtime; `getGeneration()` identifies connection replacement or closure.
- `DbRuntimeError` + `DbRuntimeErrorCode`: deterministic runtime/open failure codes for startup handling.
- `createSqliteSnapshotValidator`, `prepareValidatedSqliteSnapshot`, and `createPreparedSqliteSnapshotValidator`:
  import compatibility checks against required desktop columns/primary keys, primary-account
  topology, lookup rows, integrity and foreign/logical references. Returns a disposable
  `PreparedSqliteSnapshot` for single-open runtime adoption without double SQLite parsing.
  Validation never changes the schema. WASM loads emit local performance entries.
- `AccountRecord`: normalized account row shape for Accounts UI.
- `createTransferMonthQueryService` + `getEpochDayMonthBounds`: inclusive epoch-day month filtering for transfer list reads.
- `createTransferMutationService`: atomic replacement/deletion with original-row checks and balance reversal.
- `TransferRecord`: normalized transfer row shape for Transfers UI.
- `CreateTransferInput`, `CreateTransferResult`, and `CreateTransferBatchResult`: atomic write-path
  contracts for manual and receipt-created transfers.

Schema source of truth:

- Current PWA SQL must remain compatible with `docs/reference/conspectus-live-schema.sql`.
- `src/db/conspectusSchemaSnapshot.test.ts` validates the query services against that schema snapshot.
- When SQL query projections change, update the schema snapshot only from the selected Conspectus SQLite source database.

M5/M6 implementation target:

- Encapsulate SQL details and runtime lifecycle in this module.
- Keep feature modules dependent on typed contracts, not raw sql.js globals.
