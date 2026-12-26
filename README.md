# Conspectus-Mobile

Conspectus-Mobile is a small, modern PWA for iOS and Android to use key Conspectus features on mobile.

## Goal

Provide fast mobile access to a personal Conspectus SQLite database stored in OneDrive, without changing the desktop app.

## Core Features (MVP)

- View accounts and current balances.
- View transfers for a selected month (default: current month).
- Swipe to previous/next month.
- Add a new transfer, optionally from a saved template or an app-icon shortcut.
- Dictate or type a transfer in one German sentence and save the filled form.
- Scan receipts from the camera, images, PDFs, the clipboard or the Android share sheet.
- Tap a transfer to edit all booking fields or delete it, with matching balance updates.
- Online read access with eTag-verified cached snapshot reuse.
- Automatic settings backup in your OneDrive, restored after a reinstallation or on another device.

## Quick Receipt Scan on iPhone

In the installed app, long-press `New` and choose `Scan receipt`. This opens the camera directly,
preselects the last-used account and is the recommended way.

A separate Home Screen icon needs an Apple Shortcut:

1. In Shortcuts, create a shortcut with the `Open URLs` action and the URL
   `https://jon2050.de/conspectus/#/add?mode=receipt&preselectLast=1`. For the first transfer template, use
   `#/add?templateIndex=0`.
2. Give it a name and icon, then choose Add to Home Screen.
3. Start it once and set up the app there: sign in, select the database and configure Receipt AI.
   The account is preselected after the first receipt has been saved.

Limits: the shortcut opens Safari, whose data is separate from the installed app, hence the second
setup. Safari may delete it after seven days of use without visiting the app. The camera needs one tap
on `Open camera`. Safari's own Add to Home Screen is no alternative: a web app starts at the
manifest's start page and drops the receipt parameters.

This Shortcut path has not been verified on a physical device yet; see QA-12 in
[Manual Device QA](docs/Manual-Device-QA.md).

## Updating an Installed App

The in-app update replaces the app code only. The app icon, the icon's long-press shortcuts and the
Android share-sheet entry belong to the installation:

- **Android (Chrome)** checks for changes at most once a day when the app starts and installs them
  after the app is closed, while the device is charging and on Wi-Fi. To speed this up, open
  `chrome://webapks` in Chrome, tap Update for Conspectus, then start and close the app. No
  reinstallation is needed.
- **iOS** keeps the icon until the app is removed and added again. Each Home Screen app has its own
  storage. Before removing the old app, check in Settings under Backup that the last backup is recent.
  After signing in to the new app, accept the offer to restore your settings; database selection,
  templates and Receipt AI settings return from your OneDrive. iOS offers neither long-press shortcuts
  nor a share-sheet entry for web apps.

## Non-Goals (MVP)

- No backend server.
- No desktop app changes.
- No DB migrations in PWA.
- No offline database viewing or transfer creation.

## Tech Direction

- Svelte + TypeScript + Vite
- PWA install support
- Microsoft login (personal accounts) via MSAL
- OneDrive sync via Microsoft Graph
- SQLite in browser via sql.js
- Local cache via IndexedDB
- Durable architecture decisions, runtime flows, and safety invariants live in
  [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Getting Started

Use Node `>=22.19` (required by the Lighthouse security update).

1. Install dependencies with `npm install`.
2. Create `.env` from `.env.example`.
3. Set `VITE_AZURE_CLIENT_ID` as described in
   [docs/auth/Entra-App-Registration.md](docs/auth/Entra-App-Registration.md).
4. Run `npm run dev` and open `http://localhost:5173/`.

## Environment Setup

Create a `.env` file in the repository root. Use `.env.example` as the template.
Before setting env values, complete the Entra registration contract in
[docs/auth/Entra-App-Registration.md](docs/auth/Entra-App-Registration.md).

Required variable:

- `VITE_AZURE_CLIENT_ID`: Microsoft Entra `Application (client) ID` from the SPA
  registration in [docs/auth/Entra-App-Registration.md](docs/auth/Entra-App-Registration.md).
  - CI/CD requirement: this repository variable must also be set in GitHub Actions repository variables.

Optional deployment variables:

- `VITE_DEPLOY_BASE_PATH`: Optional base-path override for non-channel builds. `npm run dev`
  always serves from `/` so its Microsoft redirect URI remains `http://localhost:5173/`.

Startup validation:

- App startup fails fast when required variables are missing.
- A clear startup message is shown in the UI and explains how to fix the configuration.

Receipt AI testing uses a separate, Git-ignored `.env.receipt.local` for `OPENROUTER_API_KEY`,
`OPENROUTER_VISION_MODEL`, `OPENROUTER_TRANSFER_MODEL` and `RECEIPT_TEST_CASES`. These Node-only test
settings must not use the `VITE_` prefix and do not configure the app's Settings screen. See
[receipt testing](docs/Receipt-Testing.md) for setup, live diagnostics and offline feature tests.

## Local Auth Testing

For real Microsoft sign-in and OneDrive browse testing, the app must run on a redirect URI that is registered in the Entra SPA app registration.

Current local contract:

- Use `http://localhost:5173/` for local auth testing.
- Run `npm run dev`. It is pinned to `localhost:5173` and fails fast if that port is already occupied.
- Open exactly `http://localhost:5173/` in the browser.
- Restart the dev server after changing `.env`; deployment base-path overrides are intentionally
  ignored by `npm run dev` so MSAL always sends the registered localhost root as `redirect_uri`.

Important:

- Entra redirect URI matching is exact.
- `http://127.0.0.1:5173/` does not match `http://localhost:5173/`.
- Preview ports such as `http://localhost:4173/` or `http://localhost:4174/` do not work for real auth unless they are also registered in Entra.
- If you want to test real auth on another local host/port, add that exact URI to the Entra SPA redirect URI list first.

## Documentation Map

Use these documents as the canonical sources for their topics:

- Project setup, environment variables, and module layout: this README.
- Architecture decisions, runtime flows, and sync/write safety invariants:
  [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
- Entra app registration, redirect URIs, and Graph delegated scopes:
  [docs/auth/Entra-App-Registration.md](docs/auth/Entra-App-Registration.md).
- CI/CD workflow behavior, artifacts, and failure modes:
  [docs/CI-CD-Pipelines.md](docs/CI-CD-Pipelines.md).
- Release branch/tag strategy, approvals, release notes, and production verification:
  [docs/Release-Process.md](docs/Release-Process.md).
- Deterministic two-repository production rollback and incident ownership:
  [docs/Production-Rollback.md](docs/Production-Rollback.md).
- Active GitHub issue backlog, status, and dependencies:
  [docs/GitHub-Issues-Backlog.md](docs/GitHub-Issues-Backlog.md).
- Desktop database and business-rule parity reference:
  [docs/Conspectus-Desktop-Info.md](docs/Conspectus-Desktop-Info.md).
- Contribution and delivery workflow for humans and coding agents:
  [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md).
- Receipt feature tests, private photograph fixtures and opt-in OpenRouter evaluation:
  [docs/Receipt-Testing.md](docs/Receipt-Testing.md).

## Security

- HTTPS for hosted environments; `http://localhost:5173/` is the local development redirect URI.
- OAuth2 PKCE (no backend secret)
- Least-privilege Graph permissions
- Separate Microsoft account/OneDrive per user

## Architecture Modules

The codebase is organized into architecture-aligned module roots in `src/`:

- `auth`: authentication and token/session handling.
- `graph`: Microsoft Graph API client logic.
- `db`: SQLite/sql.js data access and write logic.
- `cache`: local cache persistence (IndexedDB/Dexie).
- `openrouter`: authenticated OpenRouter catalog, completion and transcription access and provider-error
  normalization.
- `features`: UI feature modules and user workflows.
- `shared`: cross-module utilities and shared state.

Each module includes:

- `README.md` with module responsibilities.
- `index.ts` as the public barrel export.

Import convention:

- Use module-root aliases for cross-module imports:
  - `@auth`
  - `@graph`
  - `@db`
  - `@cache`
  - `@openrouter`
  - `@features`
  - `@shared`
- Use relative imports only for files inside the same module.

## Quality Tooling

Local quality scripts:

- `npm run audit:dependencies` - reports all dependency advisories and fails on high/critical findings.
- `npm run format` - verifies deterministic formatting with Prettier.
- `npm run lint` - runs ESLint and fails on warnings/errors.
- `npm run typecheck` - runs Svelte + TypeScript checks in strict mode.
- `npm run check:dead-code` - checks for unused files, exports, and dependencies with Knip.
- `npm run test` - runs app Vitest tests plus script Vitest tests.
- `npm run test:changed` - runs Vitest tests affected by the diff against `origin/main`, including
  uncommitted changes. Fetch `origin/main` first; this is a development shortcut, not a release gate.
- `npm run build` - creates a production build in `dist/`.
- `npm run check:bundle-size` - checks an existing `dist/` against the committed JS/CSS raw and
  gzip budgets; run `npm run build` first.
- `npm run check:lighthouse -- <deployed-https-url>` - runs the mobile Lighthouse release
  gate three times against a deployed route, writes HTML/JSON reports under `reports/lighthouse`,
  and enforces the committed score and PWA deployment budgets. A local Chrome/Chromium install is
  required.
- `npm run test:e2e` - runs Playwright browser tests.
- `npm run test:e2e:smoke` - runs the five `@smoke` journeys in Chromium and iPhone WebKit:
  sign-in/database selection, reads, transfer creation, upload retry, offline startup, and PWA
  manifest/service-worker/offline reload. Use this for quick local browser feedback.
- `npm run test:e2e:webkit` - runs the complete iPhone WebKit suite with two local workers.
  Build-mutating tests are Chromium-only, so this WebKit-only parallel run is safe.
- `npm run check:local` - runs formatting, linting, type checking, dead-code analysis, and tests
  concurrently, then creates the production build and verifies its bundle size.

Playwright release-gate policy:

- Local runs use zero retries so deterministic failures surface immediately.
- CI uses one retry for transient browser or runner noise. The default full matrix and each CI
  shard use one worker because Chromium PWA tests modify the served build and service-worker files.
- CI rejects focused tests, records a trace on the first retry, captures failure screenshots, and
  uploads the HTML report plus raw test results when the E2E job fails. Successful tests do not
  record video or traces. Locally, use `--trace on` to diagnose a failing test.
- A test that still fails after the CI retry blocks `Quality`; repeated flaky behavior must be
  fixed at its root cause instead of increasing retries.

The `Quality` workflow runs on every push to non-`gh-pages` branches. Code-bearing non-main branches
run lint and unit tests, then the build, then isolated Chromium, Pixel 5 and iPhone WebKit shards in
parallel. Opening a PR does not repeat that run. Protected `main` merges reuse the strict, up-to-date branch gate and
run the exact-SHA build verification plus the five `@smoke` tests in Chromium and WebKit. WebKit is
also included in the default local `npm run test:e2e`; install the locked browsers with
`npx playwright install chromium webkit`.
Browser emulation supplements the required physical-device QA. Branches whose effective diff is
docs-only skip the heavy jobs.

CI test report view in GitHub:

- Open a `Quality` run and use the `Summary` tab.
- The run summary includes:
  - `Unit Test Report` (all parsed Vitest test cases from JUnit XML)
  - `E2E Test Report` (all parsed Playwright test cases from JUnit XML)

## Deployment Pipelines

- `Quality` runs on every push to non-`gh-pages` branches and is the only gate for deployments.
- `Deploy Preview` runs automatically after a successful `Quality` push run and publishes:
  - `main` to [https://jon2050.github.io/Conspectus-Mobile/previews/main/](https://jon2050.github.io/Conspectus-Mobile/previews/main/)
  - every non-`main` branch to [https://jon2050.github.io/Conspectus-Mobile/previews/test/](https://jon2050.github.io/Conspectus-Mobile/previews/test/)
- `Deploy Production` is manual, only from `main`, and deploys the current `main` commit to [https://jon2050.de/conspectus/](https://jon2050.de/conspectus/) after confirming a successful `Quality` run for that commit.
- GitHub may also show `pages-build-deployment`; that is the GitHub-managed Pages publisher for the `gh-pages` branch, not a project-owned pipeline, and it cannot be renamed in the current branch-based Pages setup.

Detailed workflow behavior, artifacts, and failure modes live in
[docs/CI-CD-Pipelines.md](docs/CI-CD-Pipelines.md).

## Contribution Workflow

The canonical issue, branch, commit, verification, review, merge, agent-collaboration, and release
workflow is maintained in [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md).

## TODO

- [ ] **Markdown documentation cleanup & consolidation**
  - [ ] Inventory and analyze all Markdown (`.md`) files across the repository (tracked files in `docs/`, `src/`, `.github/`, `.agents/`, `tests/`, and root, as well as local gitignored outputs such as `output/` and `reports/`).
  - [ ] Investigate why so many Markdown files accumulated (e.g., generated artifacts, archived workflows, overlapping docs, prompt templates, or module READMEs).
  - [ ] Clean up, prune, shorten, and merge Markdown files where appropriate without losing canonical information, and update the Documentation Map and cross-references accordingly.
