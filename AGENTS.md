# Repository Guidance for AI Agents

This file gives durable operating guidance for AI coding agents working in this repository.
Use `README.md` as the human-facing project entry point and source for setup, commands, and module
layout. Use `docs/CONTRIBUTING.md` for the contribution and delivery workflow.

## Before Editing

- Read the task, `README.md`, this file, and any task-relevant architecture, backlog,
  module, or runbook documents before changing files.
- For work that is non-trivial, ambiguous, risky, or multi-step, create a concrete plan
  before editing. The plan should name the intended files or areas, verification steps, and
  assumptions.
- Keep the working tree safe. Do not revert, overwrite, or clean up unrelated user changes.

## Scope Control

- Keep changes limited to the task. Do not modify application code, configuration, CI,
  generated output, backlog status, or unrelated documentation unless the task requires it.
- Prefer existing module boundaries, helper APIs, naming patterns, and test utilities over new
  abstractions.
- Do not invent product behavior, workflow rules, environment variables, Graph scopes, or
  deployment requirements.
- Keep generated folders such as `dist/`, `playwright-report/`, and `test-results/` out of
  review unless the task explicitly updates artifacts.
- Keep both production code and tests as simple, readable, and minimal as possible. When a feature,
  fallback, or code path is removed, remove all code, configuration, comments, and tests for it so
  no stale hints remain (at most a brief note in canonical docs when architectural rationale matters,
  and omit even that when unneeded).

## Architecture Expectations

- Source code is organized under `src/` by module: `auth`, `graph`, `db`, `cache`,
  `features`, and `shared`.
- Cross-module imports use module-root aliases such as `@auth`, `@graph`, `@db`, `@cache`,
  `@features`, and `@shared`; relative imports are for files inside the same module.
- Respect the dependency direction enforced by ESLint. Lower-level modules must not import
  feature UI or unrelated infrastructure.
- Auth and OneDrive behavior are configuration-sensitive. When changing environment variables,
  redirect URIs, Graph scopes, or sync/write behavior, update the canonical documentation named
  in the README documentation map.

## Form Validation and Required Fields UX Standard

- When creating or modifying forms with required or validated fields (such as manual transfer creation,
  transfer editing, or receipt review):
  - On submission with missing or invalid fields, all invalid controls must be identified, receive visual
    blinking feedback via `.app-input--blink` and `aria-invalid="true"`, and the viewport must scroll the
    first invalid field into view and focus it (`highlightAndFocusInvalidFields` from `fieldHighlight.ts`).
  - Account comboboxes left at unconfigured or default invalid combinations (e.g. Primary Income to
    Primary Spendings) must both be highlighted.
  - Receipt preparation must highlight and scroll to the source account combobox if Save is clicked
    without selecting an account.
  - Modifying or changing an input must clear its invalid highlight immediately (`clearFieldHighlights` /
    `clearValidation`).
  - Motion preferences (`prefers-reduced-motion: reduce`) must be respected (instant scroll and static
    highlight without CSS animation).

## Visual and UI Change Verification

- Whenever a task changes visual design, layout, or UI elements, capture screenshots of the rendered
  application at the end of implementation, inspect them directly to verify layout, contrast,
  behavior, and polish across mobile viewports, and show them to the user.

## Verification

- Choose verification that matches the risk and surface area of the change, following
  `docs/CONTRIBUTING.md`. Small changes may use `npm run test:changed`, focused browser specs, and
  `npm run test:e2e:smoke`; CI runs the complete pre-merge gate. Use the full local gate for
  cross-cutting changes, test/configuration changes, or release qualification.
- Add or update focused tests beside changed behavior. Use `src/shared/testUtils/` when an
  existing helper fits.
- Never write or retain tests for removed code (no negative tests proving a deleted path is absent
  and no leftover variants for eliminated distinctions). Remove obsolete tests together with the code
  they covered.
- Keep tests simple, clear, and focused on real observable contracts rather than common AI test
  anti-patterns:
  - avoid tautological assertions that mirror production math/logic or restate setup data;
  - avoid over-mocking internal collaborators instead of testing real boundaries, schema, or stores;
  - avoid brittle coupling to internal call counts, private helpers, or step-by-step execution
    mechanics when asserting observable state or returned outputs suffices;
  - avoid combinatorial test bloat across multiple inputs that traverse the same branch without
    distinct boundary behavior.
- For documentation-only changes, run the relevant formatting or reference checks that are
  available and practical.
- Never claim a command, test, check, or manual verification passed unless you actually ran it.
  State anything not tested.

## Delivery Report

Finish each task with a concise report that covers:

- your understanding of the task;
- changed files;
- relevant design or ownership decisions;
- the achieved result;
- commands, tests, and checks run, with results;
- what was not tested;
- remaining risks, open questions, assumptions, or follow-up work.
