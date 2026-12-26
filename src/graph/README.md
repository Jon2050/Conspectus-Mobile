# `src/graph`

Responsibility:

- Provide typed Microsoft Graph API access used by the app.
- Handle request/response mapping for OneDrive file operations.
- Map Graph failures to stable app-level error categories.

Dependency boundaries:

- May depend on `@auth` and `@shared`.
- Must not depend on `@features`.

Expected public interfaces (`src/graph/index.ts`):

- `DriveItemBinding`: stored identity for the selected OneDrive database file.
- `DriveFolderReference` and `GraphDriveItem`: typed OneDrive browse models for folder/file selection.
- `GraphFileMetadata`: eTag/size/modified metadata used by sync freshness decisions.
- Metadata includes the short-lived download URL when Graph supplies it. Downloads still recheck
  metadata before promotion; URLs are transient and never persisted in cache metadata.
- `GraphUploadResult`: post-upload metadata returned from Graph.
- `GraphClient`: browse, metadata, short-lived download URL, download, and conditional-upload operations.
- `readFileByPath` and `writeFileByPath`: small app-owned files in the signed-in user's own drive, with
  create-only and eTag-guarded writes.
- `createGraphClient`: factory that injects auth-backed bearer tokens into Graph requests.
- `GraphErrorCode` and `GraphError`: normalized failure model for UI/services.
- Read methods accept cancellation and bound the whole request, including response bodies, to
  30 seconds (120 seconds for downloads). Retry-After is exposed as a delay capped at 60 seconds;
  the feature layer owns retries. Conditional upload semantics remain separate.
- Both upload transports bound the complete request/response to 120 seconds. A confirmed 2xx
  response retains its successful status even if reading the response times out, so feature
  recovery never repeats an already acknowledged write. XHR also rejects explicit aborts.

M3 implementation target:

- Keep raw Graph REST and HTTP mapping details private to this module.
- Ensure `GraphClient` exposes the minimal operations required by M3/M4 flows.
