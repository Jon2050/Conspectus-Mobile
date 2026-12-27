# Architecture

This document is the active architecture source for Conspectus-Mobile. It records durable product
constraints, module ownership, runtime flows, and safety invariants. The completed MVP plan and its
milestone-by-milestone implementation history are preserved in
[`archive/releases/mvp/Architecture-and-Implementation-Plan.md`](archive/releases/mvp/Architecture-and-Implementation-Plan.md).

Use the repository [`README.md`](../README.md) for setup and commands, and
[`CONTRIBUTING.md`](CONTRIBUTING.md) for the contribution and delivery workflow. Operational
details belong to the specialized documents linked under
[Documentation ownership](#documentation-ownership).

## Product boundaries

Conspectus-Mobile is a static, installable PWA that provides mobile access to a personal Conspectus
SQLite database stored in OneDrive.

Durable constraints:

- The application has no backend server and no frontend client secret.
- Microsoft personal accounts are the supported identity type.
- OneDrive is the authoritative file store; the browser cache is not an independent data source.
- The PWA reads and writes the existing desktop-compatible SQLite schema but does not migrate it.
- Offline database viewing and transfer creation are not supported.
- Desktop Conspectus and Conspectus-Mobile must not use the same database concurrently.
- The mobile application and desktop application remain separate repositories and deployments.

## Technology

- Svelte, TypeScript, and Vite provide the application and build system.
- `vite-plugin-pwa` provides the manifest and injects the precache list into the custom service
  worker `src/sw.ts`.
- `pdfjs-dist` rasterizes PDF receipts in the browser and is loaded only when a PDF is used.
- `@azure/msal-browser` implements OAuth 2.0 Authorization Code flow with PKCE.
- Microsoft Graph provides OneDrive file discovery, metadata, download, and upload operations.
- `sql.js` opens and modifies SQLite bytes in the browser.
- Dexie persists database snapshots and sync metadata in IndexedDB.
- OpenRouter supplies the user-funded live model catalog, the two remote receipt stages, and speech
  recognition plus form filling for dictated transfers.
- Vitest and Playwright provide unit, integration, component, and browser coverage.

The production artifact is static and is deployed below `/conspectus/` on `jon2050.de`.

## Module structure

Source code is divided into architecture-aligned roots under `src/`:

| Module       | Ownership                                                                                                              |
| ------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `auth`       | MSAL lifecycle, account session state, token acquisition, and reauthentication                                         |
| `graph`      | Typed Microsoft Graph and OneDrive requests plus provider-error normalization                                          |
| `db`         | sql.js lifecycle, schema-compatible queries, transactions, and database-byte export                                    |
| `cache`      | IndexedDB/Dexie persistence for database snapshots and sync metadata                                                   |
| `openrouter` | Authenticated OpenRouter catalog, completion and transcription requests, model filtering, and safe error normalization |
| `features`   | Screens, user workflows, and orchestration across lower-level modules                                                  |
| `shared`     | Cross-cutting configuration, state, formatting, utilities, and reusable UI primitives                                  |

Each module exposes its public surface through `index.ts`. Cross-module imports use the aliases
`@auth`, `@graph`, `@db`, `@cache`, `@openrouter`, `@features`, and `@shared`; relative imports are
reserved for files inside the same module.

Dependency rules are enforced by ESLint:

- `features` is the composition layer and may consume all lower-level modules.
- `auth` may depend on `shared`, but not on Graph, database, cache, or feature code.
- `graph` may depend on `auth` and `shared`, but not on database, cache, or feature code.
- `db` and `cache` may depend on `shared`, but not on feature code or unrelated infrastructure.
- `openrouter` may depend on `shared`, but not on authentication, Graph, database, cache, or
  feature code.
- `shared` must not depend on `features` and must not contain feature-specific behavior.
- Infrastructure modules must never import feature UI.

The module-local README files describe their current public contracts. ESLint configuration is the
enforceable source when prose and import rules disagree.

## Runtime composition

`AppShell` is the application composition root. It resolves the concrete authentication, Graph,
cache, and database services and owns cross-route operations whose lifetime must survive route or
bottom-sheet navigation.

Important ownership rules:

- Provider details stay behind typed module interfaces.
- UI components do not issue raw Graph requests or SQL statements.
- Database queries and writes stay in `db`; multi-service orchestration stays in `features`.
- OpenRouter HTTP details and provider errors stay in `openrouter`; account-scoped receipt settings,
  prompts, readiness, and UI orchestration stay in `features`.
- App-wide auth, binding, sync, toast, network, and update state use shared stores.
- Pending transfer upload and conflict-recovery state is owned above the Add Transfer sheet so
  navigation cannot accidentally repeat the local SQL write.

## Authentication and file binding

The SPA uses MSAL with personal-account authority and exact redirect URIs for local, preview, and
production environments. The active registration and delegated-scope contract is maintained in
[`auth/Entra-App-Registration.md`](auth/Entra-App-Registration.md).

Authentication behavior:

1. Initialize MSAL and process any redirect result before route handling can discard it.
2. Restore the active account deterministically from the redirect result, current active account,
   or cached accounts.
3. When MSAL has no cached account, use a token-free account hint retained for up to 30 days to
   attempt one promptless Microsoft session restoration per browser session.
4. Acquire Graph tokens silently first. If Microsoft requires interaction after an active session
   expires, attempt one promptless redirect recovery while preserving the requesting route.
5. Keep the existing explicit sign-in or reauthentication action as the fallback when Microsoft
   cannot restore the session without user interaction.
6. Never redirect while offline. The shell shows the offline message and repeats the startup as soon
   as the connection returns.

The app runs on one origin per channel. The web host also answers under `www.`, which is not a
registered redirect URI and would have separate storage, so `main.ts` moves to the address without
`www.` before anything else starts.

The app-owned restoration record contains only the MSAL home-account ID, login hint, and expiry;
access, refresh, and ID tokens remain owned by MSAL and are never copied into app storage. Explicit
sign-out clears the record. The 30-day window controls only whether Conspectus attempts restoration:
Microsoft can still require interaction earlier because of account, browser, or tenant policy.

The selected OneDrive database binding contains `driveId`, `itemId`, filename, and parent path. It
is persisted per Microsoft account so switching accounts cannot reuse another account's binding.
The path and filename are fallback recovery data; the stable Graph item ID remains the primary
identity.

## Add entry points and deep links

`#/add` accepts one-shot parameters for the in-app quick-entry menu, manifest shortcuts, the share
target and external links such as Apple Shortcuts. `app-shell/addRouteRequest.ts` is the only parser.

| Parameter                                              | Effect                                                               |
| ------------------------------------------------------ | -------------------------------------------------------------------- |
| `mode=manual`                                          | Opens the manual form and keeps an existing draft                    |
| `mode=receipt`                                         | Opens the receipt view instead of the manual form                    |
| `mode=dictate`                                         | Opens the dictation view and starts recording                        |
| `preselectLast=1`                                      | With `mode=receipt`: preselects the last-used receipt source account |
| `template=<id>`, `templateIndex=<n>`                   | Applies a saved template by ID or by zero-based position             |
| `name`, `buyplace`                                     | Prefill text, at most 200 characters                                 |
| `amount`                                               | Positive euro amount such as `12`, `12.5` or `12,34`, no grouping    |
| `fromAccountId`, `toAccountId`, `category1Id` to `3Id` | Positive database IDs                                                |
| `shared=1`, `shareError=<code>`                        | Set only by the service worker after an Android share                |

- Invalid values are dropped. IDs are resolved against the current options, so deleted accounts or
  categories stay empty with a visible notice. Nothing is saved without the explicit Save action.
- The request stays in the URL until Add consumes it, so it survives a sign-in redirect; it is then
  replaced by `#/add`. It never overrides a transfer or receipt that is still in progress.
- The `New` navigation item opens the quick-entry menu by long press, context menu or its small
  button. `Scan receipt` clicks a capture input synchronously because iOS opens the camera only from
  a user gesture. After a cold start that gesture has expired, so a focused camera button is shown.
- Manifest shortcuts are static. Android can list the receipt scan, dictation, a new transfer and the
  first template, but never user-defined template names. iOS ignores manifest shortcuts; an Apple
  Shortcut can open the URLs above, but iOS opens them in the browser, not in the installed app.
  The README describes the setup and its limits.

## Receipt AI configuration and privacy

Receipt AI uses a user-owned OpenRouter API key stored in the browser and in the
[settings backup](#settings-backup) of the user's own OneDrive. The configuration record
is schema-versioned and keyed by the active Microsoft `homeAccountId`; it contains the key, an
independent model ID and optional gateway-declared reasoning capabilities for each AI role, and a
user override of the receipt-item grouping rules. Schema 2 reads schema-1 settings without discarding
keys, model selections or rules; the next successful settings write migrates the payload.
Both complete stage prompts and the current default grouping
rules remain versioned application assets instead of persisted user data.
An existing `transferRulesOverride` is user-owned opaque text and must survive app releases,
prompt/default-rule updates, storage migrations, catalog refreshes, and key/model changes verbatim.
Only accounts with a null override follow new application defaults. Replacing a custom override
with the current default requires the user's explicit Reset action (or configuration/local deletion).

The Settings catalog contract is:

1. Send the key only in the `Authorization` header of bodyless, no-store requests to OpenRouter's
   authenticated `/api/v1/models/user` and `/api/v1/benchmarks?source=artificial-analysis&task_type=intelligence`
   endpoints and the speech catalog described in [Dictated transfers](#dictated-transfers). They start
   in parallel and share a 5-second whole-load deadline, with caller
   cancellation and no automatic retry. A failed `/api/v1/models/user` load fails Settings validation
   without invalidating saved selections. If only `/api/v1/benchmarks` fails, times out, or returns
   an invalid payload after `/api/v1/models/user` succeeds, Settings degrades to showing eligible
   `:free` models only and preserves any saved paid model selection until benchmarks load again
   (key replacement drops the previous key's capability snapshot for preserved models).
2. Offer receipt extraction from current `:free` catalog variants with image input, exclusively text
   output, zero prompt and completion prices, and no nonzero request or image surcharge (no
   intelligence benchmark requirement). Also append paid models meeting all of: non-router/non-alias
   ID without variant suffixes (`:free`, `:batch`, `:tee`, `:exacto`, `:nitro`, `:floor`, `:extended`,
   `:online`, `:thinking`), image input, exclusively text output, zero/absent request and image
   surcharge, finite non-negative prompt/completion prices (not both zero), exact `canonical_slug`
   join to an unambiguous Artificial Analysis `intelligence_index >= 35`, and 5:1 blended cost
   `((5 * prompt + completion) * 1_000_000) / 6 <= 0.15` USD per 1M tokens.
3. Offer transfer derivation under the same free and filtered-paid rules, requiring text input
   instead of image input (image surcharge is only gated on vision). Structured-output support is not
   required. Exclude the confirmed harness-restricted `thinkingmachines/inkling:free` and
   `thinkingmachines/inkling-small:free` variants. Dynamic options in both roles exclude all
   additional output modalities.
4. Show blended cost per 1M tokens and the Artificial Analysis index next to paid model options in
   Settings without displaying the weighting ratio. Do not show those metrics for free models.
5. Keep the two model selections and their reasoning-level choices independent and allow the same
   eligible model in both roles. For each selected model with declared `supportedEfforts`, offer up
   to the lowest three supported levels (starting with `none` only when `mandatory` is `false`),
   defaulting to the lowest available level. A successful authoritative refresh removes a saved role
   selection that is no longer eligible without choosing a replacement. Authentication, network,
   parse, and provider failures on `/api/v1/models/user` disable the controls without proving the
   saved selection invalid.

The key is write-only in the UI after successful validation: the app displays only a fixed configured
state and does not put it in URLs, logs, telemetry, provider error text, service-worker caches, or
diagnostics. Browser storage is not equivalent to a server-held secret; code running in or people
controlling the same browser profile may be able to access it. Confirmed local reset removes the
record, and explicit OpenRouter deletion removes the complete record for the active account, also from
the settings backup.

Receipt capture keeps one photo button in New Transfer. On iOS and desktop it directly opens the
existing native image picker with `accept="image/*,application/pdf"` and no `capture` hint; iOS owns its camera/photo
choices, and the input also accepts PDFs. Only Android (identified by the browser user agent's Android token) opens a dismissible
source menu backed by two native file inputs: Take photo requests the outward-facing camera with
`accept="image/*" capture="environment"`; Select existing photo uses the image picker without a
capture hint. This avoids relying on Android image pickers to offer a camera option. Both inputs use the
same preflight, cancellation, normalization and analysis flow. The app does not create a camera
stream, preview, shutter, or custom gallery. Browsers without capture support may use a file picker.
Selected images are decoded with their browser-applied
orientation, limited to a 20 MiB source, resized without upscaling to a maximum 2560-pixel long edge,
and canvas-encoded once as JPEG at quality `0.85`; encoded output above 4 MiB is rejected. Canvas
re-encoding transfers raster pixels instead of original EXIF, GPS, camera, or device metadata.

PDFs are detected by type or `%PDF-` signature and take the same path: `receiptPdfDecoder.ts` renders
up to 4 pages locally into one canvas, arranged in the columns that keep pages largest. Longer,
encrypted or unreadable PDFs are rejected with a specific message instead of being truncated. The
pdf.js runtime, its worker and its JBIG2/JPEG 2000 decoders are same-origin chunks, excluded from the
service-worker precache; no PDF content leaves the browser before Stage 1.

The clipboard button reads an image, or a PDF where the browser exposes one, through
`navigator.clipboard.read()`. A paste event carrying a supported file is accepted while Add is open.

Android can share an image or PDF into the app. The service worker handles the scoped `share-target`
POST, buffers the first supported file and redirects to the receipt view. This handoff is the only
exception to the no-persistence rule below: one IndexedDB record that is deleted when it is read, at
the latest at the next app start, and on route exit, sign-out, account or binding change, reset and
failed startup. Records older than 10 minutes are never used. It survives only a sign-in redirect.
A share into the open app reloads it, so the browser asks before leaving while a write is unconfirmed.
iOS has no Web Share Target support.

Raw files, decoded surfaces, normalized bytes, and temporary object URLs remain ephemeral. The
normalization owner releases decoder/canvas resources on every outcome, and the receipt-run owner
zeroes its normalized byte buffer after the stage-1 consumer finishes or when navigation, database
binding, account, reset, sign-out, cancellation, or supersession abandons the run. No receipt image is
written to IndexedDB (except the share handoff above), SQLite, OneDrive, service-worker caches, logs, diagnostics, or application
backups. Browser and operating-system internals may still use implementation-defined temporary file
storage for native `File` and canvas APIs; the application neither requests nor retains such storage.

Receipt analysis is an abortable, two-stage feature workflow behind typed OpenRouter interfaces:

Both stages use the reasoning capabilities saved on a successful Settings catalog load/model
selection, independently bound to each role/model within the account/key settings record. A new
validated key or catalog replaces both capability snapshots; changing a model replaces its snapshot.
Late catalog responses cannot cross account/request boundaries. For models with declared
`supportedEfforts`, Settings exposes up to the lowest three levels (starting with `none` only when
optional) and defaults to the lowest level (`none` disables reasoning with `enabled: false`). Without
advertised efforts they disable optional reasoning and retain fixed mandatory reasoning.
Token-budget support alone does not declare a minimum active effort/budget. A model without
reasoning capabilities receives no invented reasoning parameter. Legacy selections lacking metadata remain usable
without a Settings visit. Unknown or damaged capabilities leave the provider default untouched:
minimum active reasoning cannot be guaranteed until a successful Settings catalog visit supplies
capabilities. No effort is guessed and no analysis-time metadata request is introduced.

1. Send the versioned app-owned extraction prompt and normalized JPEG directly to the configured
   vision model. Receipt analysis makes no catalog GET, hidden refresh or other metadata
   request. Free pricing and modalities are checked in Settings only.
   Complete stored settings work immediately after restart without visiting Settings.
2. Parse bounded non-streaming JSON. Stage-one prompt version 7 requests only store/date, the final receipt total and ordered
   positions with index, name and final amount. `receiptTotal`/`lineTotal` are signed decimal-comma
   strings with exactly two decimal digits (e.g. `"5,46"`, `"-0,25"`), without currency symbols
   or thousands separators. It requests no currency check, quantity, unit price, `kind`, conversion
   or arithmetic from the model. Deposits and returns remain normal signed positions. The parser
   converts digit strings into safe integer cents without rounding and checks the sum against
   the total locally. An error response retains typed readable metadata and items;
   unknown fields may be null. Preserve these suggestions for manual review without treating them
   as a successful extraction. Release image bytes as soon as stage one finishes.
3. Send directly to the independently configured text model, without catalog revalidation, only
   `storeName` and `items` (`index`, `name`, decimal-comma `lineTotal`), possibly partial when
   readable items exist, and the app-owned derivation prompt. Do not send extraction status,
   errorReason, receiptDate or receiptTotal. These remain local for validation and review.
   Its final `{{CUSTOM_PROMPT}}` slot is replaced once with the opaque grouping rules in the system
   message; extraction JSON is a separate user message. Never send the image or Microsoft
   account, Conspectus account, balance,
   transfer-history, category-table, database, or OneDrive data.
4. Request the app-owned JSON format in the versioned prompt without `response_format` or
   `require_parameters`. Validate the returned JSON locally. The editable grouping
   rules are opaque prompt text: the app inserts them verbatim and does not parse, interpret,
   or validate their group/category mapping. The second model only assigns positions to groups
   with summary names and category arrays and one shared `buyplace`, allowing merchant-name normalization according to
   the grouping rules. Stage 2 (prompt version 12) returns only status, errorReason, shared buyplace and
   `groups` with name, categoryNames and sourceItemIndexes. Exactly one group is valid. The system
   template explains the receipt context and input/output fields: storeName is the printed
   merchant, items are receipt positions, groups contain assignments, and buyplace derives from
   storeName. lineTotal is only an optional price-context hint; the model never calculates, modifies,
   sums or outputs amounts. The template otherwise contains only the generic task and JSON structure; the editable default rules (version 9)
   define the named categories and business assignments. Rules replace the final placeholder once,
   without a separate user-rules wrapper or any mention of transfers/users in the model instruction.
   Gastronomy has priority and groups all positions together; otherwise ordinary food plus all
   deposits/discounts/returns, sweets/sweet drinks, and household goods have separate rule sections.
   Only the local parser converts wire groups to the existing internal transfer data. It returns no `amountCents`,
   `receiptDate` or `receiptTotalCents`; the parser copies
   the validated extraction date to every local transfer and retains the extraction total locally.
   The shared purchase location is expanded into each local transfer command. Both prompts require
   German model-declared error reasons for display. Local validation proves bounded output structure, positive integer-cent transfer
   amounts calculated locally from the referenced signed `lineTotalCents`, exact once-only
   source-line coverage, overflow-checked intermediate sums and an exact receipt-total match.
   Discounts/returns retain their signs. Legacy model-supplied amounts are rejected as unknown keys.
   Partial groups also require nonempty, known, unique references and overflow-safe local sums;
   missing/invalid references never produce zero or an invented valid group. Nonpositive groups
   cannot be a complete success. Model-declared errors retain bounded partial groups and metadata. A model's incorrect
   "ok" remains rejected, but typed fields can still seed the manual draft after local validation fails.
5. While processing, animate the active step marker and show a localized waiting message without
   invented percentages. Respect reduced-motion preferences and stop the activity indicator when
   waiting for review or after a failure. Show the valid source accounts without preselection (only the
   explicit `preselectLast=1` receipt shortcut preselects the last-used valid account), then one shared date and purchase location,
   followed by editable transfer names, up to three categories and amounts. Users can add/remove
   rows. Each row has a collapsed list of assigned article names, without quantities or prices.
   A numbered button for every other current row moves that source item to the selected group;
   numbers follow the displayed order after adding/removing rows. Moves recalculate both affected
   amounts from the signed source lines with safe-cent overflow checks, replacing manual amounts
   on those two rows only. A row can be removed only when it contains no items. Item data stays
   transient and is released with the draft at command handoff or context reset. There is no
   photograph-again action inside an active receipt form; close and reopen Add to start anew.
   All data is transient and cleared on route/context replacement; ordinary options refresh
   and offline transitions preserve the review draft. Stage 2 never receives the source selection.
   Display both the entered sum and any extracted receipt total. A difference is informational:
   the user may be correcting an OCR mistake, so the manual batch is validated against entered
   amounts rather than the old OCR coverage proof. Currency is not checked.
6. Only an explicit Save (including deliberate form submission) validates the reviewed inputs,
   resolves category names uniquely against current local options and targets the sole primary
   spendings account. It reuses Add Transfer validation and type derivation, freezes the resulting
   batch, and claims it once. Neither analysis completion nor account selection writes anything.
   Revalidate the batch against the authenticated verified-current
   runtime, and apply all transfer inserts and balance changes in one SQLite transaction. Export one
   full snapshot and send it through the existing eTag/`If-Match` upload boundary. The final progress
   step remains active until OneDrive acceptance and required cache reconciliation; only then is the
   exact singular/plural created count shown.

After command handoff, image, extraction, raw response, and derivation state is released. A retryable
pre-commit upload failure retains only the already exported database bytes and the eTag against
which they were produced, so retry repeats neither the AI stages, local validation, transaction,
nor export and cannot attach stale bytes to newer cached metadata. An eTag conflict instead discards those
stale bytes, refreshes the authoritative runtime, retains only the immutable commands, revalidates
them, and waits for an explicit save-again action without adding a review screen. When OneDrive
accepts the upload but local cache persistence fails, the remote commit is final: all write retries
are disabled and the app forces verified reconciliation. A remaining reconciliation failure says
that OneDrive is already updated and cannot resume the batch. If the local transaction commits but
the subsequent SQLite export fails or is empty, the app closes that runtime and restores the
verified OneDrive snapshot before enabling another write, preventing an unreported local batch from
entering a later upload.

Both calls use the explicitly selected model without model or provider fallback and a 90-second
whole-response completion deadline. Availability is diagnosed by the actual request: HTTP 404
or explicit model/endpoint-unavailable types map to a localized role-specific Settings hint.
Authentication (401/403), rate limiting, network, timeout and malformed responses remain distinct;
generic provider failures do not imply a missing model. These failures never clear saved selections
or known review data. Use the user-selected reasoning level from the lowest three supported
efforts (defaulting to the lowest level, including `none` when optional); models without advertised
efforts disable optional reasoning and retain mandatory reasoning. Unknown capabilities leave the
provider default untouched. Mandatory reasoning is never disabled. The opt-in benchmark compares these
settings with `enabled: false` where allowed. Both calls add no app
owned ZDR or data-collection routing restriction, so stricter OpenRouter account preferences and
guardrails remain effective. Any transport, model, parsing, validation, cancellation, or
supersession failure performs no SQLite, cache, Graph, or OneDrive mutation. Provider and analysis
errors preserve known typed data for manual review; cancellation or context replacement clears it.
A completed
older run cannot publish over a newer run or changed application context.

These validations prove structural and arithmetic consistency, not that the model classified every
receipt line into the semantically correct user-defined group. The capture UI discloses this residual
risk before analysis; users maintain the grouping and category rules in Settings.

Receipt derivation may simplify the merchant name according to the user's rules. The shipped
default rules classify abbreviated or ambiguous items by plausibility using receipt context;
items without a plausible matching rule belong to the uncategorized fallback group `Sonstiges`.
Grocery deposits/returns belong to normal
food, and the whole-receipt restaurant rule takes precedence. All grocery discounts/returns belong
to the normal-food group under the default rules. Nonpositive receipts or groups fail closed. Custom rules remain opaque prompt
text. Before capture and again on picker return, local preflight requires valid account topology;
the default rules additionally require all five referenced category names to exist uniquely.
Temporary same-context options loading suspends saving. Options errors disable Save while keeping
the draft; session replacement invalidates it. Catalog and completion failures never retry models
automatically; known data remains available for manual review or a deliberate fresh capture.

Saving requires the explicit review Save action. A completed save, manual or receipt, closes the Add
sheet and returns to the transfer list; the receipt information panel asks for review before saving
and points to editing saved transfers in the transfer list. No cross-run duplicate
detector or persistent receipt fingerprint is claimed. The image limits bound source/output bytes and output
dimensions, not peak decoder memory or OCR legibility. Provider and physical-device qualification
are tracked separately in [the AP4 evidence record](reviews/2026-10-20-ap4-receipt-qualification.md).

Stage 1 sends the receipt image to OpenRouter and a routed vision provider, while stage 2 sends only
the extracted receipt data to OpenRouter and a routed text provider. Settings summarizes this in
plain words under `AI features`. Provider
logging, retention, and training policies vary. The app does not force ZDR or no-data-collection
routing because that would remove eligible free endpoints; stricter OpenRouter account settings and
guardrails still apply.

## Dictated transfers

`features/dictation` turns one spoken or typed German sentence into the fields of the normal manual
form. It asks no follow-up questions and never saves: the user checks the form and taps Save.

1. `dictationRecorder.ts` records with `MediaRecorder` from the moment the view opens until the user
   taps again, at most 60 seconds, so pauses for thought never end a recording. The browser decodes the
   recording and `wavEncoding.ts` writes 16 kHz mono WAV, the one format every speech provider accepts.
   Practically silent audio is rejected locally because speech models invent sentences for it. The
   microphone is released on completion, cancellation, close and when the page is hidden.
2. The selected speech model transcribes the audio with the language fixed to German. Typed text skips
   both steps and needs no speech model.
3. The transfer model of the receipt settings, with its reasoning level, returns one JSON object.
   `dictationPrompt.ts` owns the fixed prompt; it is not editable. The user's grouping rules are passed
   along as category knowledge, but categories named in the sentence take precedence. The request
   prefers the provider with the lowest latency, which may cost more than the catalog price shown in
   Settings; one dictation still costs a small fraction of a cent.
4. `dictationResult.ts` matches names tolerantly against the current accounts and categories. Unknown or
   ambiguous names stay empty instead of being guessed; a missing account offers the last-used one.

The recognized text survives a failed step 3, so only that step is repeated. Audio exists in memory
only. Requests contain the audio or, in step 3, the sentence, the names of the user's own accounts and
categories, the grouping rules and the current date; never balances, identifiers or existing transfers.

Settings offers speech models from the account-filtered
`/api/v1/models/user?output_modalities=transcription` catalog. OpenRouter publishes no quality or speed
benchmark for speech, so `openrouter/transcriptionModels.ts` lists the models qualified by our own German
measurements, best first. Of these, only currently available models below $0.20 per hour of audio are
shown with their live price and measured response time. Adding a new model therefore needs an app
update; see [Dictation model testing](Dictation-Model-Testing.md). When the
speech catalog cannot be loaded, the saved selection stays valid. OpenRouter requires at least $0.50 of
available credit for every audio request, even for free models; the app explains this rejection.

## Verified-online read flow

OneDrive is authoritative. Cached bytes may be opened only after the current remote metadata proves
they are fresh.

Startup and forced-refresh orchestration follows this sequence:

1. Resolve the authenticated account and its stored file binding while preloading the `sql.js` WASM
   runtime concurrently. Bootstrap stays in a loading state until authentication and the first
   database decision complete; no timer declares readiness.
2. Require online connectivity and fetch current Graph metadata, including the eTag and, when
   supplied, its download URL. `databaseRefreshController` coalesces requests for the same session.
3. Reuse an already open, clean runtime only when its own account/file/version/generation still
   matches the remote version. This path reads no cached bytes, reopens no SQLite connection,
   preserves active forms/receipt analysis, and emits no success toast.
4. Otherwise, inspect cache metadata separately, verify a matching cached snapshot or download the
   current file. Forced refresh skips cache reads. Downloads recheck remote metadata before
   promotion so a concurrent replacement cannot attach newer metadata to older bytes. Validated
   downloads and accepted uploads persist a SHA-256 digest in cache metadata alongside the eTag.
5. Verify cached or imported snapshots before opening them for use:
   - Matching cached snapshots with a stored SHA-256 digest verify byte integrity via SHA-256 instead
     of repeating full SQLite scans. Missing digests (legacy cache entries) fall back to full SQL
     validation, while digest mismatches or malformed digests clear the damaged cache entry and
     recover via fresh OneDrive download.
   - Fresh downloads and unhashed cached snapshots validate size, SQLite signature, integrity,
     required columns and integer primary keys, unique primary income/spendings accounts, transfer
     types, and declared/logical references through a disposable prepared SQLite handle that
     `browserDbRuntime` adopts without re-parsing bytes. The DB module owns validation and performs
     no schema migration; any validation, cache-persistence, cancellation, or supersession failure
     disposes the handle before adoption, and cache persistence must succeed before opening an
     imported snapshot for use.

6. Close or withhold the database runtime when authentication, metadata, download, validation, or
   connectivity fails.

Consequences:

- Cached financial data is never shown as current without a successful online freshness check.
- Invalid cached snapshots are cleared by file identity and downloaded again. An unavailable cache
  fails closed with a targeted retry; bindings and receipt settings are retained. There is no
  uncached write mode and no automatic whole-app reset.
- Transient Graph network failures use a small capped retry policy; authentication, permission,
  binding, conflict, and validation failures fail fast into explicit recovery states.
- Settings remains accessible when financial routes are unavailable.
- Session invalidation aborts superseded Graph and snapshot preparation work as well as guarding
  result publication.
  Graph reads include body-consumption deadlines (30 seconds for metadata/browse/URLs, 120 seconds
  for database download); catalog requests have a 5-second deadline and no automatic retry.
  Startup uses at most three transient attempts, exponential backoff and Retry-After capped at
  60 seconds. These conservative bounds are not claims about measured mobile network latency.
- `failurePresentation` supplies localized failure classes and recovery actions. Startup uses one
  primary recovery surface; technical diagnostics remain available to local code/logging, rather
  than being presented as the primary UI message. Remote-commit failures retain AP1 reconciliation.
- Local Performance API entries named `conspectus:*` measure auth, metadata, cache, download,
  validation, runtime open and the first data decision. No content, identity, or key is recorded
  or transmitted. Settings is loaded on demand; receipt owners remain above the route lifecycle.

## Transfer write flow

Creating one manual transfer or an automatic validated receipt batch mirrors the desktop
application's business and database behavior:

1. Require online state and a ready, current database runtime.
2. Validate the date, name, positive integer-cent amount, available account selections, category
   selections, and primary-account combination rules.
3. Derive the desktop-compatible transfer type from the selected account types.
4. In one SQLite transaction, insert the transfer or every transfer in the batch and apply every
   matching source/destination balance change. Any statement failure rolls back the entire action.
5. Export a new full SQLite byte snapshot.
6. Upload the full file to OneDrive with `If-Match` using the opened runtime's original eTag.
7. After remote success, persist the uploaded bytes and returned eTag and refresh visible data.

Editing and deletion use the same commit, export, eTag upload and recovery boundary. Tapping a
transfer opens the shared manual fields in a bottom sheet without receipt capture. An edit keeps
the transfer ID, reverses the original balance effects and applies the replacement in one SQLite
transaction. Deletion removes the row and reverses its balance effects in one transaction. Both
operations compare the original booking with the current row before writing; a changed or missing
booking must be reopened rather than overwritten after a refresh or conflict. The shell retains
pending mutations across sheet closure and route navigation; retries upload the original exported
bytes without repeating balance changes.

Safety invariants:

- Manual input and receipt command preparation consume the same form/amount/date/account/type
  rules from `features/transfers`. The receipt feature does not import route-owned validation.

- Manual entry and receipt batches use `transferCommitController`; their adapters own input
  validation and presentation, while the common controller owns commit, retry and recovery.
- All forms collecting or preparing transfer fields (manual Add Transfer, Edit Transfer sheet, and
  Receipt Preparation review) adhere to a unified required-field validation and focus standard:
  - Submitting with missing or invalid inputs causes all invalid controls to blink via `.app-input--blink`
    (`@keyframes app-input-blink`) and sets `aria-invalid="true"`.
  - The viewport scrolls the first invalid control into view, and focus is placed on it
    (`highlightAndFocusInvalidFields` from `app-shell/routes/fieldHighlight.ts`).
  - When account comboboxes are left at their initial default pairing (_Primary Income_ and
    _Primary Spendings_), both comboboxes are identified and highlighted simultaneously.
  - In receipt review, clicking Save without a selected source account immediately scrolls to and
    blinks the source account combobox without attempting database mutation or displaying a restart error.
  - Any input change or selection clears the visual highlight (`clearFieldHighlights` / `clearValidation`).
  - Motion reduction (`prefers-reduced-motion: reduce`) is respected via `scrollIntoView({ behavior: 'auto' })`
    and `animation: none` with static error borders.
- `databaseSession` binds a verified runtime to an immutable account, drive, item, base eTag and
  generation. A new transaction requires a verified, clean session; byte-only retry requires the
  original session. Identity is checked again after asynchronous cache and token work, before PUT.
- A write owns the session until its upload attempt finishes. Refresh is deferred during that
  interval; starting refresh revokes write permission until a matching snapshot is opened.
  Failed replacement opens cannot leave the previous runtime authorized for writing. Reset and
  sign-out revoke the session before their asynchronous work begins.
- Tabs keep independent runtime provenance even though IndexedDB is shared. Each PUT retains its
  own base eTag; a newer cached eTag causes a conflict before PUT, and `If-Match` arbitrates
  concurrent server writes. Cache metadata never advances an older runtime's base version.
- Every sql.js export restores and checks required connection PRAGMAs, including on export
  failure. If restoration fails, the runtime closes and loses its generation.
- A failed SQL statement rolls back the entire local transaction.
- Success is not shown before OneDrive accepts the upload.
- A retryable transport failure retries the already exported bytes; it does not repeat the local
  SQL transaction. The retry remains bound to its original eTag and becomes a conflict if cached
  authoritative metadata has advanced.
- A post-transaction export failure closes the locally changed runtime and restores the verified
  OneDrive snapshot before another write is allowed.
- Missing or otherwise untrustworthy cached upload metadata after a local commit uses the same
  authoritative restore path; the locally changed runtime is never left available for a later
  unrelated export.
- A cache failure after remote success is a reconciliation problem, not a retryable remote write.
- A lost response or server failure can leave the remote outcome unknown. The UI identifies that
  uncertainty. Before offering a retry, the upload handoff attempts a read-only confirmation for
  up to 30 seconds: the remote eTag must have advanced, the size and downloaded bytes must exactly
  match the exported snapshot, and a metadata recheck must confirm the same eTag. Account, file and
  runtime context must remain current throughout. A proven match completes the normal cache/session
  update without another PUT or SQL write. Failed or inconclusive checks retain the original error;
  only the original bytes and eTag may be retried. A subsequent conflict discards
  those bytes and refreshes without replaying commands or claiming the transfer was not saved.
- An eTag conflict discards stale pending bytes, closes the current sql.js runtime, downloads and
  validates the latest OneDrive snapshot, and reopens the runtime. Manual entry then allows review
  and resubmission of its draft; receipt creation revalidates immutable commands and requires an
  explicit save-again action without exposing a review surface or rerunning either model.
- The application never silently overwrites a remotely changed database.
- Both XHR and fetch uploads allow up to 120 seconds for the request and response, rather than
  aborting XHR after 30 seconds. After the browser reports all bytes sent, progress becomes
  indeterminate and explicitly waits for OneDrive confirmation; sent bytes alone never mean saved.

## Data compatibility

Monetary amounts are integer cents. Dates are SQLite integer epoch days. Month queries use inclusive
UTC-safe epoch-day bounds. Transfer creation follows the desktop account-role and transfer-type
rules.

The tracked schema contract is
[`reference/conspectus-live-schema.sql`](reference/conspectus-live-schema.sql). Query and write
changes must remain compatible with that snapshot and its schema contract tests. The desktop parity
reference and known source caveats are documented in
[`Conspectus-Desktop-Info.md`](Conspectus-Desktop-Info.md).

## Local persistence and reset

Local persistence contains only the data needed for account-specific binding, verified-online cache
reuse, and application operation:

- schema-versioned selected-file bindings;
- schema-versioned per-account OpenRouter receipt settings containing the user-owned API key, the
  receipt, transfer and speech model IDs, and an optional grouping-rules override;
- cached database bytes and their matching eTag/sync metadata;
- MSAL-managed authentication state;
- the token-free authentication restoration hint described above;
- PWA/service-worker caches and short-lived UI state.
- the browser-wide transfer-list sort preference (oldest first by default or newest first),
  applied only to presentation and retained across app restarts;
- the browser-wide startup tab preference (`conspectus.startupTab`: `accounts` by default,
  `transfers`, or `add`), applied only when opening without a valid explicit hash route;
- the browser-wide Transfers monthly summary visibility toggles
  (`conspectus.transfersSummaryPreferences`, defaulting to Expenses only);
- per-account, per-binding last-used manual and receipt account IDs (`conspectus.lastUsedAccounts`),
  recorded only after confirmed save commits to power quick-select buttons and the receipt shortcut;
- schema-versioned manual transfer templates per account and binding
  (`conspectus.manualTransferTemplates`), managed in Settings;
- a per-account record of the last settings backup (`conspectus.settingsBackup`), see below.

Confirmed local reset clears app-owned bindings, database snapshots, and app cache data after
closing active Dexie connections. It also clears OpenRouter receipt settings, stored last-used
account quick-select entries (`conspectus.lastUsedAccounts`), manual transfer templates, and their in-memory UI state. It
intentionally preserves the Microsoft authentication session, restoration hint, and browser-wide
presentation preferences (startup tab, Transfers monthly summary toggles, and transfer-list sort
order) so the user can rebind without an unnecessary sign-in. Sign-out remains a separate explicit
action. The reset also forgets the last settings backup, so it can neither delete nor change the file in
OneDrive, and the app offers to restore that file afterwards.

## Settings backup

Browser storage is lost when the PWA is reinstalled. `app-shell/settingsBackup` therefore keeps one JSON
file, `/Apps/Conspectus Mobile/settings.json`, in the signed-in user's OneDrive. It uses the existing
`Files.ReadWrite` scope.

Included are the database binding, transfer templates, last-used accounts, startup tab, transfer sort
order, monthly summary options and all OpenRouter settings. MSAL data and restoration hints, database
snapshots, sync metadata, receipts and session state are never part of the file. Startup tab, sort order
and summary options are shared by all accounts in the same browser and thus end up in each account's file.

Privacy: the file contains the OpenRouter key in readable form. Anyone with access to the user's OneDrive
can read it, and OneDrive keeps earlier file versions for a while after the key was deleted in Settings.
A key that must no longer work has to be revoked at OpenRouter. The local backup record stores only a
SHA-256 hash of the key; the key never appears in URLs, logs or error texts.

### Compatibility contract

The file must stay readable for every app version on every platform:

- UTF-8 JSON with `format: "conspectus-mobile-settings"`, `schemaVersion`, a random `backupId` of the file
  and `sections`. It contains no device, browser or sign-in identifier; database-specific entries are keyed by drive and item ID, which
  are the same on every device of the account.
- Changes are additive only. Section names, field names and meanings never change, so `schemaVersion`
  stays 1. A higher number is read as far as possible and written back unchanged.
- Unknown top-level data, sections, fields and entries survive when an older version writes the file.
  Unknown data goes only with the object it describes: when the user deletes an entry or the OpenRouter
  configuration, or selects another database (drive or item ID) or model (ID). Numbers must fit a
  JavaScript number.
- Missing sections and fields leave the local value unchanged and are added by the next backup.
- Every section is validated separately with the rules of its store. An unusable section is skipped,
  reported in Settings and stays in the file until the user changes that setting on the device.
- A file that is not valid JSON, has another format or exceeds 1 MiB is never overwritten.

`settingsBackupSections.ts` is the only registry. A new persisted setting needs one entry there and a call
to `notifySettingsChanged` where it is stored. `tests/fixtures/settings-backup/v1.json` is frozen: never
edit it to make a test pass.

### Writing and restoring

- A backup runs 3 seconds after a change, after startup when something is not backed up yet, and again
  when the app returns to the foreground or comes online. It starts only after the first database decision,
  waits for a running transfer write, and never opens a sign-in. Failures appear only in Settings.
- The app compares the local settings with those of the last confirmed backup and applies only the
  difference to the current file. Changes from several devices are thus combined; on a real conflict the
  device that writes wins. Without a confirmed backup nothing is deleted and defaults replace nothing.
  Model and reasoning level, and the parts of the database binding, are always taken together.
- Updates use `If-Match`; creation fails if the file exists. After a conflict the app reads and merges
  again, at most four times. Settings whose upload outcome is unknown stay recorded in one combined entry
  of bounded size, so a deletion after a lost response still reaches the file.
- Data that was backed up here and is now missing from the file was deleted on another device. It is not
  uploaded again unless the user changes it here; for OpenRouter only a new key counts as such a change.
  If the `backupId` differs, the file was deleted and started anew, and nothing counts as deleted.
  Going back to an older file version in OneDrive keeps the `backupId`: templates and OpenRouter settings
  missing from that version count as deleted.
- Every step checks that the account is still active, including directly before the upload request.
- Other devices never change local settings by themselves. An installation without account settings offers
  the restore once; Settings offers it at any time. A restore prefers the values of the file, removes
  templates and OpenRouter settings that another device deleted, keeps what was never backed up or was
  edited here since (for OpenRouter, only a new key), checks
  that the browser stored everything, and then selects the database, which starts the normal open flow
  including its recovery for missing files. Open views are rebuilt with the restored values.

## PWA lifecycle and deployment

The service worker uses prompt-based updates. A waiting version must not automatically reload an
open transfer form; the user explicitly activates the update, after which the app reloads once the
new worker is active.
Update discovery runs on registration, when the app returns to the foreground or comes online,
and hourly while active. Concurrent checks are coalesced; discovery never activates the update.
After confirmation the app sends `SKIP_WAITING`, observes the waiting worker's activation directly,
and reloads the accepting page. It does not depend on Workbox's `isUpdate` flag or a
`controllerchange` event, which can be absent after a hard refresh bypassed service-worker control.
An already activated worker from another tab is handled by reloading. A 15-second watchdog aborts
stalled activation and returns a visible, retryable error if activation or navigation does not
complete; update notifications cannot re-enable duplicate activation while a request is applying.
Updates that activate immediately on an uncontrolled page are also offered visibly instead of
leaving the old in-memory bundle running without a prompt.

Footer and Settings identify the running JavaScript bundle using immutable build-time metadata.
Stable builds display only the package release version (for example, `1.1.0`); production requires
a stable version without prerelease or commit suffixes. Prerelease local/preview builds retain the
short commit suffix. The full checked-out Git commit remains in the embedded metadata and
`build-info.json` for deployment verification. The UTC timestamp records the actual build,
not commit or deployment time. The app never overwrites these values with separately fetched server
metadata, which could belong to another build while a PWA update is waiting for confirmation.

Deployment uses two isolated channels:

- fixed GitHub Pages preview slots for `main` and non-`main` work;
- a manually approved production build scoped to `/conspectus/`, handed to the website repository
  as an immutable artifact with deployment identity metadata.

The website repository owns staged publication and atomic promotion of the production subtree. This
repository owns build qualification, artifact identity, dispatch, live identity verification,
rollback target validation, and post-deploy monitoring. Detailed workflow behavior belongs in
[`CI-CD-Pipelines.md`](CI-CD-Pipelines.md); release and rollback execution belong in the runbooks
listed below.

## Security and privacy

- OAuth uses PKCE and delegated permissions; no client secret is shipped.
- Graph access is limited to the scopes in the Entra registration contract.
- The app stores no telemetry by default and no server-side copy of the financial database.
- Production requires HTTPS; localhost HTTP is used only for the registered development callback.
- Downloaded and uploaded content is treated as untrusted external data until validated.
- The deployment CSP permits OpenRouter only as an explicit `connect-src`; catalog requests use
  `cache: no-store`, omit browser credentials, reject redirects, and never expose provider response
  bodies as user-facing errors.
- The app does not start inside a frame, because the production host cannot send `frame-ancestors`.
  The policy contract is documented in [`CI-CD-Pipelines.md`](CI-CD-Pipelines.md#security-policy).
- SQL values are parameterized and database mutations are transactional.
- Dependency advisories, CSP behavior, build output, and deployment identity are checked in CI and
  deployment workflows.
- Temporary high/critical dependency exceptions require an explicit, time-bounded entry in
  [`security/Dependency-Vulnerability-Exceptions.md`](security/Dependency-Vulnerability-Exceptions.md).

The current production-host security limitation and any release-specific risk acceptance belong in
release evidence, not in this architecture document.

## Quality boundaries

Changes should be verified in proportion to their risk. The normal code gate is formatting, lint,
type checking, unit/integration tests, production build, bundle budgets, and Playwright coverage
when browser behavior is affected.

Tests are layered by responsibility:

- unit tests protect pure rules, state transitions, validation, mappings, and error normalization;
- sql.js and fixture-backed integration tests protect schema and transaction behavior;
- component tests protect view states and accessibility contracts;
- Playwright protects cohesive user journeys and PWA behavior;
- physical-device QA protects platform behavior that desktop automation cannot establish.

## Documentation ownership

Use one canonical document per topic:

| Topic                                                      | Canonical source                                                                                     |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Setup, commands, aliases, and module entry point           | [`README.md`](../README.md)                                                                          |
| Contribution and delivery workflow                         | [`CONTRIBUTING.md`](CONTRIBUTING.md)                                                                 |
| Active GitHub issue backlog and status                     | [`GitHub-Issues-Backlog.md`](GitHub-Issues-Backlog.md)                                               |
| Durable architecture, runtime flows, and safety invariants | This document                                                                                        |
| Entra redirects and Graph delegated scopes                 | [`auth/Entra-App-Registration.md`](auth/Entra-App-Registration.md)                                   |
| Desktop parity and business-rule reference                 | [`Conspectus-Desktop-Info.md`](Conspectus-Desktop-Info.md)                                           |
| Tracked SQLite schema                                      | [`reference/conspectus-live-schema.sql`](reference/conspectus-live-schema.sql)                       |
| CI/CD workflows and artifact contracts                     | [`CI-CD-Pipelines.md`](CI-CD-Pipelines.md)                                                           |
| Release execution                                          | [`Release-Process.md`](Release-Process.md)                                                           |
| Physical-device release gate                               | [`Manual-Device-QA.md`](Manual-Device-QA.md)                                                         |
| Production rollback                                        | [`Production-Rollback.md`](Production-Rollback.md)                                                   |
| Dependency vulnerability exceptions                        | [`security/Dependency-Vulnerability-Exceptions.md`](security/Dependency-Vulnerability-Exceptions.md) |

Do not append issue completion notes or release evidence to this file. Implementation history
belongs in GitHub issues, pull requests, Git history, or the archive.
