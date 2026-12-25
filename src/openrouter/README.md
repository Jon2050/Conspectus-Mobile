# `src/openrouter`

Responsibility:

- Encapsulate authenticated OpenRouter HTTP requests and response parsing.
- Normalize provider failures without exposing API keys or provider response bodies.
- Settings fetches `/api/v1/models/user` and
  `/api/v1/benchmarks?source=artificial-analysis&task_type=intelligence` in parallel with a
  5-second whole-load deadline, accepts caller cancellation and never retries automatically. The speech
  catalog `/api/v1/models/user?output_modalities=transcription` loads alongside; its failure only leaves
  `transcriptionModels` undefined.
  Settings offers an explicit catalog retry. Receipt analysis never invokes either GET.
  Completion deadlines remain separate.
- Derive current free receipt-vision and text model options from the account-filtered catalog's
  prices and image/text capabilities. Free options require the catalog's explicit `:free` variant
  and exclusively text output, with no intelligence benchmark requirement.
- Derive paid options from the same catalog joined by exact `canonical_slug` to unambiguous
  Artificial Analysis benchmark entries with `intelligence_index >= 35` and 5:1 blended cost
  `<= $0.15` per 1M tokens (excluding router/alias IDs, variant suffixes, surcharges and
  non-text-only output). If the benchmarks request fails or is malformed, return free models only
  and set `benchmarksUnavailable: true`.
- Derive speech model options in `transcriptionModels.ts` from an app-owned list of models qualified for
  German, the live catalog and a price below $0.20 per hour of audio, normalizing the mixed billing units.
- Transcribe one WAV recording in `transcriptionClient.ts` with a 20-second timeout. Both POST clients
  share the bounded transport and error normalization of `openRouterRequest.ts`.
- Expose `getSelectableOpenRouterReasoningEfforts` to return the lowest three declared efforts
  (starting with `none` only when reasoning is optional).
- Classify missing model/endpoint failures at the completion boundary, separately from auth,
  rate limits, network, timeouts, malformed responses and generic provider failures.
- Send non-streaming text and ephemeral local-JPEG chat completions with provider fallback disabled.
  Interactive callers can instead ask for the fastest provider with `prefersLowLatency`.
- Completions use a 90-second timeout and accept explicit reasoning controls. Live catalog reasoning
  capabilities saved by Settings determine supported efforts and whether off is permitted; no model-name guessing.
  Receipt production requests explicitly enable the lowest positive supported effort. Without
  advertised active efforts they disable optional reasoning and retain fixed mandatory reasoning.
  `enabled: true` alone selects provider defaults, not a guaranteed low effort. Token-budget support
  alone does not declare a minimum active effort/budget. Unknown/legacy capabilities leave the
  provider default untouched, without a guaranteed minimum until a successful Settings refresh.
- Exclude the two confirmed harness-only Inkling free variants. Current model/endpoint metadata
  lack a machine-readable harness-access filter, so this narrow exclusion supplements live filtering.
- JSON shape is requested in the app-owned prompts and validated locally. Completions do not send
  `response_format` or require structured-output provider support.

Dependency boundaries:

- May depend on `@shared` when shared provider-neutral utilities are needed.
- Must not depend on authentication, Graph, database, cache, or feature code.

The module does not own Microsoft-account configuration, receipt prompts, receipt validation,
two-stage orchestration, or UI state. Those concerns remain in `src/features`.
