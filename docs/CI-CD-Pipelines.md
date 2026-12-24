# CI/CD Pipelines

This document is the canonical operational reference for maintainers who change or diagnose this
repository's GitHub Actions. It defines workflow triggers, gates, artifacts, deployment channels,
and failure behavior. Release approval and execution remain owned by
[`Release-Process.md`](Release-Process.md). It also explains the GitHub-managed Pages workflow that
appears in the Actions UI.

Production workflow success is necessary but is not the complete release gate. Every production
release must follow the single checklist in [`Release-Process.md`](Release-Process.md), including
human release-owner acceptance and the physical-device evidence from
[`Manual-Device-QA.md`](Manual-Device-QA.md). The active default-branch ruleset strictly requires
the `Quality Gate`; the additional human and device gates are recorded in the release pull request.

## GitHub Action pinning

All third-party and GitHub-maintained actions in repository workflows are pinned to full commit SHAs with their reviewed release version in an adjacent comment. To update an action, review the upstream release and commit, replace both the SHA and version comment in every workflow use, run the local quality gate, and review the workflow diff before merging.

After these pinned workflows reach the default branch, repository administrators must enable **Require actions to be pinned to a full-length commit SHA** in **Settings → Actions → General**. That repository setting is intentionally applied after publication so it cannot block the unpinned workflow revision already on the default branch.

## Workflow Graph

```mermaid
flowchart TD
  Push[Push to any non-gh-pages branch] --> Quality[Quality]
  Audit[Dependency Audit]
  Schedule[Weekly schedule] --> Audit
  Quality --> Audit
  Quality -->|success + reusable preview artifact| Preview[Deploy Preview]
  Preview --> PreviewLighthouse[Mobile Lighthouse preview gate]
  Main[Current main commit] -->|manual start + successful Quality required| Production[Deploy Production]
  Production -->|fresh audit required| Audit
  Production --> Website[Jon2050/Jon2050_Webpage deploy workflow]
  Production --> Smoke[Production smoke verification]
  Smoke --> ProductionLighthouse[Mobile Lighthouse production gate]
  KnownGood[Known-good commitSha + deployRunId] --> Rollback[Rollback Production]
  Rollback -->|validated existing artifact| Website
  Rollback --> Smoke
  MonitorSchedule[Twice-hourly schedule or manual check] --> Monitor[Post-Deploy Monitor]
  Monitor -->|two consecutive failures| Incident[GitHub monitor incident]
  Monitor -->|recovery| Incident
```

## Fixed URLs

- Main preview: `https://jon2050.github.io/Conspectus-Mobile/previews/main/`
- Shared non-main preview: `https://jon2050.github.io/Conspectus-Mobile/previews/test/`
- Production: `https://jon2050.de/conspectus/`

## Workflows

### `Dependency Audit`

- File: [`.github/workflows/dependency-audit.yml`](../.github/workflows/dependency-audit.yml)
- Trigger: weekly schedule, manual dispatch, and reusable calls from every push-triggered `Quality`
  run. Opening or updating a pull request does not duplicate the push audit.
- Purpose:
  - scan the complete npm dependency tree, including development tooling
  - fail when npm reports a high or critical vulnerability
- Depends on: the committed `package-lock.json`
- Failure behavior:
  - a failed reusable call fails `Quality` and blocks preview and production eligibility
  - `Deploy Production` repeats the audit immediately before its build so newly published advisories fail closed
- Notes:
  - moderate and low findings remain visible but do not fail the M8-03 threshold
  - temporary exceptions require a narrowly scoped, reviewed, time-bounded entry in [`docs/security/Dependency-Vulnerability-Exceptions.md`](security/Dependency-Vulnerability-Exceptions.md); there are no active exceptions

### `Quality`

- File: [`.github/workflows/quality.yml`](../.github/workflows/quality.yml)
- Trigger: every push to every branch except `gh-pages`
- Purpose:
  - validate dependency security, formatting, linting, type safety, dead code, unit tests, preview build correctness, bundle size, and Playwright smoke
  - produce the reusable `quality-preview-dist` artifact after `Build App (Preview)`
- Stage graph for code-bearing non-main branches:
  - `Dependency Audit` and `Detect Relevant Changes` start immediately
  - `Format, Lint, Typecheck, and Dead Code` and `Unit Tests` run in parallel after change detection
  - `Build App (Preview)` starts only after both succeed, so a failure there starts neither the build
    nor any browser job
  - bundle and channel verification run inside the build job before its artifact is uploaded
  - two Chromium, two Pixel 5 and six iPhone WebKit E2E shards fan out after the verified build
  - `Quality Gate` joins every result
- Protected `main` merge graph:
  - dependency audit and change detection
  - exact-SHA preview build with bundle and channel verification
  - five `@smoke` tests in both Chromium and iPhone WebKit: critical user journeys and the PWA
    manifest/service-worker/offline reload test
  - `Quality Gate`
- Depends on: none
- Downstream dependencies:
  - `Deploy Preview`
  - `Deploy Production` (manual, current `main` commit only)
- Failure behavior:
  - if any quality job, including the dependency audit, fails, no downstream preview deployment or manual production deployment can proceed for that commit
  - branches whose effective diff is docs-only skip the heavy jobs and therefore do not emit deployable artifacts
- Notes:
  - uses `actions/setup-node` npm cache; browser jobs run on Ubuntu 24.04 inside the official
    Playwright Noble container, pinned by version and image digest. The image includes browser
    binaries and OS libraries, avoiding per-job APT updates and package installations. The workflow
    contract test requires the image version to match the locked `@playwright/test` version; update
    the image tag and verified digest together when upgrading Playwright. E2E jobs have a 20-minute
    timeout and retain the complete browser matrix and existing test retries. Every
    browser uses test-level shards (`--fully-parallel --shard=N/M --workers=1`), each with its own
    artifact copy and server. This balances the large app-shell spec without concurrent writes to the same `dist`.
    Extra container startups can increase runner minutes while reducing elapsed time.
    Keep Chromium on one worker inside a shared build: its PWA update tests mutate the files.
  - successful tests do not record video or traces; failure screenshots and first-retry traces
    provide diagnostics without paying the recording cost on every successful browser context
  - cancels in-progress runs for the same ref via workflow concurrency
  - the build job checks `dist` against the JS/CSS bundle budgets before validating base-path
    correctness, manifest `start_url` and `scope`, install icons, service worker scope, document CSP,
    artifact-owned Apache security headers, and root-path leakage, then uploads the verified artifact
  - the active no-bypass, strict, rebase-only main ruleset requires the full branch `Quality Gate` to
    be current before merging; the lighter main run therefore verifies the exact merged build and
    critical runtime path in Chromium and WebKit, including real service-worker offline reload.
    The full WebKit suite remains required before merge. The default local
    Playwright configuration also includes WebKit, with no environment opt-in. No extra retries or
    skips mask offline reload failures. Physical Safari/PWA QA remains a separate required gate.
  - `Quality Gate` is the single branch-protection check that should be required on `main`

#### Fast development feedback

The sequence is local focused checks → one full branch push gate → protected merge → exact-SHA
build and Chromium/WebKit smoke → main preview. Opening a pull request adds no extra test run.
`Deploy Preview` reuses the verified build and runs live availability/Lighthouse checks; it does
not repeat Vitest or Playwright. GitHub's `pages build and deployment` publishes `gh-pages` and
does not run the application test suite either.

Use `npm run test:changed` and `npm run test:e2e:smoke` locally for small changes, supplemented by
the affected browser specs. `npm run test:e2e:webkit` runs the complete WebKit suite with two local
workers; the build-mutating Chromium tests are excluded from that project. Changes to test
infrastructure or broad shared behavior still warrant the complete local suite. Release
qualification retains its full local and device gates.

Observed baseline on 2026-10-22: [branch run 39776949818](https://github.com/Jon2050/Conspectus-Mobile/actions/runs/39776949818)
took 7m44s, with 6m18s spent executing WebKit tests; unit and build jobs took 33s and 24s.
[Main run 39789199369](https://github.com/Jon2050/Conspectus-Mobile/actions/runs/39789199369)
took 7m44s and repeated 6m20s of WebKit tests, while Chromium smoke took 8s.
Sharding targets the branch bottleneck; the focused main gate removes the full post-merge repeat.
Runner queues, container startup and Pages publication still add latency. Measure new hosted runs
after rollout before assigning a guaranteed end-to-end time.

On 2026-12-24, [run 51490959678](https://github.com/Jon2050/Conspectus-Mobile/actions/runs/51490959678)
with the parallel build and five browser jobs took 5m57s.
[Run 51495014319](https://github.com/Jon2050/Conspectus-Mobile/actions/runs/51495014319) with the
build gate and eight browser jobs took 6m02s: the gate starts the browser jobs 50 seconds later, and
one of four WebKit shards needed 4m06s. The matrix therefore uses six WebKit shards.

#### Package manager

The project stays on npm. In these runs, `npm ci` with the restored npm cache took 8 to 14 seconds
per job, while the browser tests took minutes. pnpm could save only a few seconds and would require
migrating the lockfile, dependency audit, workflows and local setup. Reconsider it if installation
becomes a relevant share of the pipeline time.

#### Bundle size budgets

`Build App (Preview)` runs `npm run check:bundle-size` against its exact preview output before
upload. The checker recursively includes every `.js` and `.css` file under
`dist`, including generated service-worker and Workbox runtime files. WASM, source maps, images,
HTML, manifests, and other asset types are outside the M8-04 JS/CSS budget scope.

The committed limits in [`bundle-size-budgets.json`](../bundle-size-budgets.json) are aggregate
limits per asset class:

| Asset class |                Raw limit |              Gzip limit |
| ----------- | -----------------------: | ----------------------: |
| JavaScript  |   1 MB (1,000,000 bytes) |  1 MB (1,000,000 bytes) |
| CSS         |  0.25 MB (250,000 bytes) | 0.25 MB (250,000 bytes) |
| PDF runtime | 1.9 MB (1,900,000 bytes) |  0.6 MB (600,000 bytes) |

These are the user-selected aggregate ceilings, using decimal MB rather than binary MiB.
They replace incremental allowances for individual features. Gzip measurements remain visible,
but use the same ceilings so there is no smaller compressed-size gate. All lazy and worker
chunks still count; these totals do not represent startup download size or a runtime speed test.

The PDF runtime (`receiptPdfDecoder` and the pdf.js worker) is the one separately budgeted exception.
It is downloaded only when a PDF receipt is used and is not precached. Its limit never offsets the
application JavaScript limit.

Raw totals guard parse, storage, and uncompressed delivery cost. Gzip totals are calculated by
compressing each emitted file independently and summing the results, matching separate network
resources. A missing JS/CSS class or any exceeded limit fails the build job, which blocks E2E,
preview deployment, production eligibility, and the branch `Quality Gate`.

When a budget is exceeded:

1. Run `npm run build` and `npm run check:bundle-size` locally, then use the file-level report to
   identify the largest changed artifact.
2. Inspect the change or dependency that caused the growth and remove unused code or dependencies.
3. If the code is not needed during startup, use justified lazy loading or chunking and confirm the
   aggregate total actually improves.
4. Re-run the complete local quality gate.
5. Raise a limit only for intentional, reviewed product growth, and document the rationale in the
   pull request. Never raise a budget only to make CI green.

### `Deploy Preview`

- File: [`.github/workflows/deploy-preview.yml`](../.github/workflows/deploy-preview.yml)
- Trigger: successful `Quality` `workflow_run` events for push runs
- Purpose:
  - publish the verified preview artifact from `Quality` to GitHub Pages
  - deploy `main` to `/previews/main/`
  - deploy every non-`main` branch to the shared `/previews/test/` slot
  - run one mobile Lighthouse release check for the shared non-main slot and the three-run median
    release gate for the main slot
- Depends on:
  - a successful `Quality` run
  - the presence of the `quality-preview-dist` artifact on that `Quality` run
- Failure behavior:
  - if GitHub Pages is unavailable or the preview URL does not become reachable in time, the workflow fails
  - if Lighthouse collection, live PWA checks, or a release threshold fails, the workflow and GitHub deployment record fail
  - if the triggering `Quality` run is no longer the current tip of its branch, the workflow exits cleanly without deploying
  - if the triggering `Quality` run did not produce a preview artifact, the workflow exits cleanly without deploying
- Notes:
  - reuses the built artifact from `Quality`; it does not rebuild
  - serializes preview deployments by fixed slot (`main` or `test`) to avoid races
  - always uploads the completed Lighthouse HTML/JSON reports, machine-readable result, and Markdown summary before enforcing the score result

### `Deploy Production`

- File: [`.github/workflows/deploy-production.yml`](../.github/workflows/deploy-production.yml)
- Trigger: manual `workflow_dispatch`
- Purpose:
  - confirm that the current `main` commit already has a successful `Quality` run
  - re-scan dependencies immediately before building to catch advisories published after `Quality`
  - build the production app for `/conspectus/`
  - verify the production build output and append `deploy-metadata.json`
  - publish exactly one immutable artifact named `conspectus-mobile-production-<commitSha>` from the deploy run itself
  - verify website consumer contract compatibility
  - dispatch the deterministic handoff event to `Jon2050/Jon2050_Webpage`
  - wait for the live production site to expose the expected deploy identity
  - run the mobile Lighthouse release gate against the verified live production route
- Depends on:
  - manual operator start from `main`
  - a successful `Quality` run for the current `main` commit
  - repository secret `WEBSITE_REPO_DISPATCH_TOKEN`
- Failure behavior:
  - fails if started from a branch other than `main`
  - fails if the current `main` commit has no successful `Quality` run
  - fails if the fresh dependency audit reports a high or critical vulnerability
  - fails if the production build, metadata generation, or artifact verification steps fail
  - fails if the website repo workflow contract is incompatible
  - fails if dispatch is rejected or if production smoke verification does not observe the expected `deploy-metadata.json`
  - fails if Lighthouse collection, live PWA checks, or a release threshold fails
- Notes:
  - rebuilds the app for production because the production base path (`/conspectus/`) differs from the preview URLs
  - the website repo target defaults to `Jon2050/Jon2050_Webpage` and can be overridden with `WEBSITE_REPO_FULL_NAME`
  - production smoke target defaults to `https://jon2050.de/conspectus/` and can be overridden with `PRODUCTION_APP_BASE_URL`
  - the production artifact is a static PWA scoped to `/conspectus/` on `jon2050.de`; the website consumer validates `index.html`, the document CSP, and the optional `.htaccess` defense-in-depth headers before upload
  - production smoke validates the live document CSP, referrer-policy meta tag, padded Apple touch icon, and reachable `any` plus `maskable` 192px/512px manifest icons without requiring PHP or hosting-package response-header support
  - the CSP keeps general JavaScript evaluation disabled while allowing the narrower WebAssembly permission required by sql.js plus the Microsoft login, Graph, and OneDrive download endpoints used by the app; `img-src` permits ephemeral `blob:` URLs for receipt-decoder fallback, without enabling blob scripts or frames
  - the current free host does not emit runtime CSP, `X-Content-Type-Options`, or `Referrer-Policy` response headers; the owner accepted this documented MVP limitation on 2026-07-22, while the document policies and optional artifact-owned `.htaccess` remain enforced by build and smoke contracts
  - the footer fetches `deploy-metadata.json` with browser caching disabled so a newly deployed identity is not hidden by an older cached metadata response
  - service-worker updates remain prompt-based: an open client shows **Update now** instead of replacing the running shell automatically, protecting unsaved transfer state; closing all app tabs and reopening also lets an activated update take control
  - Lighthouse runs only after production smoke observes the expected commit and deploy-run identity; a failure blocks release acceptance but does not attempt an automatic rollback

### `Rollback Production`

- File: [`.github/workflows/rollback-production.yml`](../.github/workflows/rollback-production.yml)
- Trigger: pull requests that change the rollback contract, or manual dispatch with a known-good
  `commitSha`, `deployRunId`, and explicit execute choice
- Purpose:
  - prove that a historical successful `main` production artifact is still available and unexpired
  - verify the exact run provenance, artifact metadata, and current website-consumer contract
  - support a no-mutation dry run before releases and before an incident rollback
  - in execute mode, redispatch the validated existing artifact and require production smoke checks
    to observe its exact identity
- Depends on:
  - an unexpired `conspectus-mobile-production-<commitSha>` artifact from the selected successful
    `Deploy Production` run
  - repository secret `WEBSITE_REPO_DISPATCH_TOKEN`
  - the compatible `Jon2050/Jon2050_Webpage` consumer workflow
- Failure behavior:
  - rejects malformed inputs, non-`main` or unsuccessful producer runs, missing/expired artifacts,
    metadata mismatches, consumer-contract drift, dispatch errors, and live identity mismatches
  - never dispatches in pull-request or manual dry-run mode
  - execution is main-only, serialized with production deployment, and never cancels an active run
- Notes:
  - rollback reuses immutable Actions artifacts and repository dispatch; it performs no manual FTP or
    filesystem operation
  - live verification retries for at most eight minutes, leaving time for the incident procedure in
    [`Production-Rollback.md`](Production-Rollback.md) to complete inside 15 minutes
  - artifact retention is 90 days, so release preparation must confirm at least one recent
    known-good rollback target

### `Post-Deploy Monitor`

- File: [`.github/workflows/post-deploy-monitor.yml`](../.github/workflows/post-deploy-monitor.yml)
- Trigger: scheduled at minutes 7 and 37 of every hour, or manual `workflow_dispatch` from `main`
- Purpose:
  - discover the exact live `commitSha`, `deployRunId`, and `qualityRunId` from production metadata
  - run the same app-route, manifest, service-worker, icon, scope, document-policy, and identity
    checks used after production deployment
  - retain machine-readable result and state evidence for 30 days
  - open or update one GitHub incident after two consecutive failures and close it after recovery
- Depends on:
  - the production route at `https://jon2050.de/conspectus/`
  - the live `deploy-metadata.json` identity generated by `Deploy Production`
  - GitHub Actions cache state on `main` for the consecutive-failure count and last-known-success
    identity
- Failure behavior:
  - the first failed run records evidence and fails without opening an incident
  - the second consecutive failed run creates the incident; later failures add comments to it
  - a successful run resets the counter and comments on and closes any open monitor incident
  - a complete production outage uses the last-known-success identity in the alert so the source
    artifact and deploy run remain actionable
- Notes:
  - runs are serialized so scheduled and manual checks cannot race the failure counter
  - the workflow rejects non-`main` manual runs before restoring shared monitor state or mutating
    the incident lifecycle
  - manual `simulate_failure=true` still runs the real smoke first, then records a controlled
    failure; run it twice to verify alert creation and follow with a normal manual run to verify
    recovery and incident closure
  - incident creation and comments always use Markdown body files; no alert payload is assembled
    with escaped newline strings

### Lighthouse mobile release budgets

Main preview and production deployments run the pinned Lighthouse CLI three times with its mobile
profile against the real deployed HTTPS route. Category thresholds use the median to reduce normal
measurement variance. The high-churn shared non-main preview runs the same checks once for faster
feedback; main and production retain the release-grade three-run evidence. Deterministic audits must
pass in every collected run.

| Check                                                 | Minimum | Main/production | Non-main preview |
| ----------------------------------------------------- | ------: | --------------- | ---------------- |
| Performance                                           |     80% | Median          | Single run       |
| Accessibility                                         |     90% | Median          | Single run       |
| Best Practices                                        |     90% | Median          | Single run       |
| HTTPS                                                 |    100% | Every run       | Every run        |
| Mobile viewport (`viewport-insight` in Lighthouse 13) |    100% | Every run       | Every run        |

The release runner also checks the deployed same-origin PWA manifest, route-correct `start_url` and
scope, browser-confirmed service-worker registration/scope, and required 192px/512px install icons.
These checks replace the deprecated Lighthouse PWA category; the project does not invent a
synthetic replacement score.

Each run appends a score table to the GitHub Actions summary and uploads its HTML/JSON reports plus
machine-readable summary for 90 days. Preview artifacts are named
`lighthouse-preview-<slot>-<commitSha>` and production artifacts are named
`lighthouse-production-<commitSha>`. The report upload executes before final threshold enforcement,
so evidence remains available when a measured score fails.

To reproduce a deployed-route check locally with Chrome/Chromium installed:

```sh
npm run check:lighthouse -- https://jon2050.github.io/Conspectus-Mobile/previews/test/
```

## Security policy

[`scripts/security-policy.mjs`](../scripts/security-policy.mjs) is the source of truth for the
Content Security Policy and the security response headers. `index.html` and `public/.htaccess` repeat
its values, and `verify-build-channel.mjs` fails the build when they differ.

| Protection                                         | Delivered in production by                                 |
| -------------------------------------------------- | ---------------------------------------------------------- |
| CSP and referrer policy                            | Meta tags in `index.html`                                  |
| Framing (`frame-ancestors`)                        | `src/main.ts`, which does not start the app inside a frame |
| `X-Content-Type-Options` and the CSP as a response | `.htaccess`, which the current host ignores                |
| HTTPS (`Strict-Transport-Security`)                | The host                                                   |

The local test server sends all headers, so the browser tests cover the app under the full policy.

To change the CSP:

1. Extend the accepted policies in `Jon2050/Jon2050_Webpage`
   (`scripts/validate-conspectus-security-headers.mjs`) first. That workflow rejects an artifact with
   an unknown policy before the upload, so production stays unchanged. Keep the previous policy
   accepted for rollbacks.
2. Change the policy here in all three files. Add the previous policy to `RETAINED_DOCUMENT_CSPS`,
   which keeps the monitor green until the deployment and lets a rollback pass its live check.
3. After the deployment, run `Post-Deploy Monitor` manually.

To undo a policy change, use [`Production-Rollback.md`](Production-Rollback.md). If the hosting
changes, check the live headers with `curl -I https://jon2050.de/conspectus/` and add them to
`verify-production-deploy-smoke.mjs` once they arrive.

## GitHub-Managed Pages Workflow

### `pages-build-deployment`

- Source: GitHub Pages, not this repository
- Trigger in the current setup: publishing updates from the `gh-pages` branch
- Purpose:
  - GitHub takes the committed `gh-pages` content and makes it available at the Pages site URL
- Notes:
  - this workflow is not defined in `.github/workflows/`
  - it cannot be renamed while the repository uses branch-based Pages publishing
  - it is an implementation detail of `Deploy Preview`, not one of the project-owned pipelines

## Artifact Contract

### Build identity (`build-info.json`)

Every Vite build generates one identity object, embeds it in the JavaScript bundle, and emits the
same object as `build-info.json`. Its fields are `version` (the package version, with no suffix for
stable versions), `commitSha` (full checked-out Git SHA), and `buildTimeUtc` (UTC build time).
Release versions in `package.json` and `package-lock.json` remain governed by the release process;
ordinary commits do not require a package-version bump. Prerelease versions in local/preview builds
retain an eight-character commit suffix (`+local` for source archives without Git). CI fails if the
checked-out commit cannot be resolved. Production builds and artifact verification require a stable
`X.Y.Z` version, rejecting `-dev`, other prerelease labels and commit suffixes.
Build jobs fetch complete Git history and release tags. A package version below a stable published
`vX.Y.Z` tag fails the build, including a prerelease below an already released identical core
version. The current package version is `1.2.2`. Commit identity remains a separate metadata field
and is checked against the expected deployment SHA and embedded bundle even for stable versions.

`verify-build-channel.mjs` rejects missing or invalid metadata, an unexpected commit (`--commit`),
and metadata whose identity is absent from the app bundle. `Quality` and `Deploy Production` supply
the expected source SHA. Preview publication reuses the identity in the qualified artifact without
rebuilding it. Production handoff reads `buildTimeUtc` from this file instead of creating a later
deployment timestamp. Rollbacks retain the original artifact's identity.

Footer and Settings always show the running bundle's identity. A previously installed PWA can keep
showing its previous build until the user accepts the update banner. After deployment, compare the
preview's `preview-deploy-marker.json` and `build-info.json` with that display to distinguish an old
local client from an outdated deployment. Builds published before this contract have no
`build-info.json`; their version/time are embedded in their JavaScript bundle.

### `quality-preview-dist`

- Producer: `Quality`
- Consumer: `Deploy Preview` and `Quality` `E2E Smoke Tests`
- Contents: preview `dist/` for the fixed slot of the triggering branch

### `conspectus-mobile-production-<commitSha>`

- Producer: `Deploy Production`
- Consumers: the website repository deploy workflow and `Rollback Production`
- Required metadata file: `deploy-metadata.json`
- Required Apache security configuration: `.htaccess`
- Required static app-shell entrypoint: `index.html`
- Required metadata fields:
  - `channel`
  - `basePath`
  - `sourceBranch`
  - `commitSha`
  - `buildTimeUtc`
  - `qualityRunId`
  - `deployRunId`

### `lighthouse-preview-<slot>-<commitSha>` / `lighthouse-production-<commitSha>`

- Producers: `Deploy Preview` and `Deploy Production`
- Contents: one report for non-main previews or three reports for main/production, plus
  `summary.json` and `summary.md`
- Retention: 90 days
- Failure behavior: reports remain available when collection completed but a release threshold failed

## Repository Links

- Source repository: [Jon2050/Conspectus-Mobile](https://github.com/Jon2050/Conspectus-Mobile)
- Website consumer repository: [Jon2050/Jon2050_Webpage](https://github.com/Jon2050/Jon2050_Webpage)
- Website consumer workflow: [Jon2050/Jon2050_Webpage/.github/workflows/deploy.yml](https://github.com/Jon2050/Jon2050_Webpage/blob/master/.github/workflows/deploy.yml)
