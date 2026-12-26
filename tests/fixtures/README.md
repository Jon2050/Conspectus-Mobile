# `tests/fixtures`

Shared fixture data for DB-service and settings-backup tests.

- `test.db`: deterministic baseline schema + sample rows for accounts, transfers, categories, and transfer types.
- `settings-backup/v1.json`: frozen settings backup as written by the first version. It must stay readable
  and must never be edited.
- `settings-backup/newer-version.json`: settings backup with data unknown to this version.
- Tests must treat fixture files as read-only and mutate only runtime copies/in-memory state.
