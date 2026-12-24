// Derives free receipt models and benchmark-filtered paid models for both receipt AI roles.
import {
  parseOpenRouterReasoningCapabilities,
  type OpenRouterReasoningCapabilities,
} from './reasoning';
import type { OpenRouterTranscriptionModelOption } from './transcriptionModels';
export interface OpenRouterModelOption {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  readonly reasoning?: OpenRouterReasoningCapabilities;
  readonly paid?: boolean;
  readonly blendedCostPerMillion?: number;
  readonly intelligenceIndex?: number;
}

export interface OpenRouterCompatibleModelCatalog {
  readonly visionModels: readonly OpenRouterModelOption[];
  readonly transferModels: readonly OpenRouterModelOption[];
  readonly benchmarksUnavailable?: boolean;
  /** Undefined when the speech catalog could not be loaded; saved selections then stay valid. */
  readonly transcriptionModels?: readonly OpenRouterTranscriptionModelOption[];
}

export class OpenRouterCatalogResponseError extends Error {
  constructor() {
    super('OpenRouter returned an invalid model catalog.');
    this.name = 'OpenRouterCatalogResponseError';
  }
}

const PAID_MODEL_MIN_INTELLIGENCE_INDEX = 35;
const PAID_MODEL_MAX_BLENDED_COST_PER_MILLION = 0.15;
const PAID_MODEL_INPUT_WEIGHT = 5;
const PAID_MODEL_OUTPUT_WEIGHT = 1;
const PAID_MODEL_PRICE_EPSILON = 1e-12;

const EXCLUDED_PAID_SUFFIXES = [
  ':free',
  ':batch',
  ':tee',
  ':exacto',
  ':nitro',
  ':floor',
  ':extended',
  ':online',
  ':thinking',
] as const;

// Confirmed gateway 403 "Gate Free Endpoints by Agentic Harness". The current catalog and
// endpoint metadata expose no capability flag for this access gate. Exclude only these variants.
const HARNESS_RESTRICTED_MODELS = new Set([
  'thinkingmachines/inkling:free',
  'thinkingmachines/inkling-small:free',
]);

interface ParsedCatalogModel {
  readonly id: string;
  readonly canonicalSlug: string;
  readonly name: string;
  readonly inputModalities: ReadonlySet<string>;
  readonly outputModalities: ReadonlySet<string>;
  readonly pricing: Record<string, unknown>;
  readonly reasoning?: OpenRouterReasoningCapabilities;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const toStringSet = (value: unknown): ReadonlySet<string> => {
  if (!Array.isArray(value)) {
    return new Set();
  }

  return new Set(
    value
      .filter((entry): entry is string => typeof entry === 'string')
      .map((entry) => entry.trim().toLowerCase())
      .filter((entry) => entry.length > 0),
  );
};

const parseCatalogModel = (value: unknown): ParsedCatalogModel | null => {
  if (!isRecord(value) || !isRecord(value.architecture) || !isRecord(value.pricing)) {
    return null;
  }

  const id = typeof value.id === 'string' ? value.id.trim() : '';
  const name = typeof value.name === 'string' ? value.name.trim() : '';
  const canonicalSlug = typeof value.canonical_slug === 'string' ? value.canonical_slug.trim() : '';
  if (!id || !name) {
    return null;
  }

  const reasoning = parseOpenRouterReasoningCapabilities(value.reasoning);
  return {
    id,
    canonicalSlug,
    name,
    inputModalities: toStringSet(value.architecture.input_modalities),
    outputModalities: toStringSet(value.architecture.output_modalities),
    pricing: value.pricing,
    ...(reasoning ? { reasoning } : {}),
  };
};

const parseNonNegativePrice = (value: unknown): number | null => {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? value : null;
  }

  if (typeof value === 'string') {
    const normalized = value.trim();
    if (!normalized) {
      return null;
    }
    const parsed = Number(normalized);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  }

  return null;
};

const isZeroPrice = (value: unknown, optional: boolean): boolean => {
  if ((value === undefined || value === null) && optional) {
    return true;
  }

  if (typeof value !== 'string' && typeof value !== 'number') {
    return false;
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) && value === 0;
  }

  const normalizedValue = value.trim();
  return /^[+-]?(?:0+(?:\.0*)?|\.0+)(?:e[+-]?\d+)?$/i.test(normalizedValue);
};

const hasFreeBasePricing = (model: ParsedCatalogModel): boolean =>
  model.id.endsWith(':free') &&
  isZeroPrice(model.pricing.prompt, false) &&
  isZeroPrice(model.pricing.completion, false) &&
  isZeroPrice(model.pricing.request, true);

const getPaidBlendedCostPerMillion = (model: ParsedCatalogModel): number | null => {
  if (
    model.id.startsWith('openrouter/') ||
    model.id.startsWith('~') ||
    EXCLUDED_PAID_SUFFIXES.some((suffix) => model.id.endsWith(suffix))
  ) {
    return null;
  }

  if (!isZeroPrice(model.pricing.request, true)) {
    return null;
  }

  const prompt = parseNonNegativePrice(model.pricing.prompt);
  const completion = parseNonNegativePrice(model.pricing.completion);
  if (prompt === null || completion === null || (prompt === 0 && completion === 0)) {
    return null;
  }

  return (
    ((PAID_MODEL_INPUT_WEIGHT * prompt + PAID_MODEL_OUTPUT_WEIGHT * completion) * 1_000_000) /
    (PAID_MODEL_INPUT_WEIGHT + PAID_MODEL_OUTPUT_WEIGHT)
  );
};

const isRouterPseudoModel = (model: ParsedCatalogModel): boolean => model.id === 'openrouter/free';

// Receipt requests need JSON text only. Zero text-token prices do not cover other output
// modalities: audio generators can advertise free text while still charging for audio.
const hasTextOnlyOutput = (model: ParsedCatalogModel): boolean =>
  model.outputModalities.size === 1 && model.outputModalities.has('text');

const isFreeVisionModel = (model: ParsedCatalogModel): boolean =>
  !isRouterPseudoModel(model) &&
  hasFreeBasePricing(model) &&
  isZeroPrice(model.pricing.image, true) &&
  model.inputModalities.has('image') &&
  hasTextOnlyOutput(model);

const isFreeTransferModel = (model: ParsedCatalogModel): boolean =>
  !isRouterPseudoModel(model) &&
  hasFreeBasePricing(model) &&
  model.inputModalities.has('text') &&
  hasTextOnlyOutput(model);

const parseIntelligenceScores = (payload: unknown): ReadonlyMap<string, number> | null => {
  if (!isRecord(payload) || !Array.isArray(payload.data)) {
    return null;
  }

  const scores = new Map<string, number>();
  const seen = new Set<string>();
  for (const entry of payload.data) {
    if (
      !isRecord(entry) ||
      typeof entry.source !== 'string' ||
      !entry.source.trim() ||
      typeof entry.model_permaslug !== 'string' ||
      !entry.model_permaslug.trim()
    ) {
      return null;
    }

    const score = entry.intelligence_index;
    if (
      score !== null &&
      score !== undefined &&
      !(typeof score === 'number' && Number.isFinite(score) && score >= 0)
    ) {
      return null;
    }

    if (entry.source !== 'artificial-analysis') {
      continue;
    }

    const slug = entry.model_permaslug.trim();
    if (seen.has(slug)) {
      scores.delete(slug);
      continue;
    }
    seen.add(slug);
    if (typeof score === 'number') {
      scores.set(slug, score);
    }
  }

  return scores;
};

const toFreeOption = (model: ParsedCatalogModel): OpenRouterModelOption => ({
  id: model.id,
  name: model.name,
  label: `${model.name} — ${model.id}`,
  ...(model.reasoning ? { reasoning: model.reasoning } : {}),
});

const toPaidOption = (
  model: ParsedCatalogModel,
  intelligenceScores: ReadonlyMap<string, number>,
  requireImageInput: boolean,
): OpenRouterModelOption | null => {
  if (!model.canonicalSlug || !hasTextOnlyOutput(model)) {
    return null;
  }
  if (requireImageInput) {
    if (!model.inputModalities.has('image') || !isZeroPrice(model.pricing.image, true)) {
      return null;
    }
  } else if (!model.inputModalities.has('text')) {
    return null;
  }

  const blendedCostPerMillion = getPaidBlendedCostPerMillion(model);
  if (
    blendedCostPerMillion === null ||
    blendedCostPerMillion > PAID_MODEL_MAX_BLENDED_COST_PER_MILLION + PAID_MODEL_PRICE_EPSILON
  ) {
    return null;
  }

  const intelligenceIndex = intelligenceScores.get(model.canonicalSlug);
  if (intelligenceIndex === undefined || intelligenceIndex < PAID_MODEL_MIN_INTELLIGENCE_INDEX) {
    return null;
  }

  return {
    id: model.id,
    name: model.name,
    label: `${model.name} — ${model.id}`,
    paid: true,
    blendedCostPerMillion,
    intelligenceIndex,
    ...(model.reasoning ? { reasoning: model.reasoning } : {}),
  };
};

const sortOptions = (options: readonly OpenRouterModelOption[]): readonly OpenRouterModelOption[] =>
  [...options].sort((left, right) => {
    const nameComparison = left.name.localeCompare(right.name, 'en', { sensitivity: 'base' });
    return nameComparison === 0 ? left.id.localeCompare(right.id) : nameComparison;
  });

const toSortedUniqueOptions = (
  models: readonly ParsedCatalogModel[],
  toOption: (model: ParsedCatalogModel) => OpenRouterModelOption | null,
): readonly OpenRouterModelOption[] => {
  const optionsById = new Map<string, OpenRouterModelOption>();

  for (const model of models) {
    if (optionsById.has(model.id)) {
      continue;
    }
    const option = toOption(model);
    if (option !== null) {
      optionsById.set(model.id, option);
    }
  }

  return sortOptions([...optionsById.values()]);
};

export const parseOpenRouterCompatibleModelCatalog = (
  value: unknown,
  benchmarkPayload?: unknown,
): OpenRouterCompatibleModelCatalog => {
  if (!isRecord(value) || !Array.isArray(value.data)) {
    throw new OpenRouterCatalogResponseError();
  }

  const parsedModels = value.data
    .map(parseCatalogModel)
    .filter((model): model is ParsedCatalogModel => model !== null)
    .filter((model) => !HARNESS_RESTRICTED_MODELS.has(model.id));

  const intelligenceScores =
    benchmarkPayload === undefined ? null : parseIntelligenceScores(benchmarkPayload);
  const benchmarksUnavailable = intelligenceScores === null;

  const freeVision = toSortedUniqueOptions(parsedModels, (model) =>
    isFreeVisionModel(model) ? toFreeOption(model) : null,
  );
  const freeTransfer = toSortedUniqueOptions(parsedModels, (model) =>
    isFreeTransferModel(model) ? toFreeOption(model) : null,
  );

  const paidVision = intelligenceScores
    ? toSortedUniqueOptions(parsedModels, (model) => toPaidOption(model, intelligenceScores, true))
    : [];
  const paidTransfer = intelligenceScores
    ? toSortedUniqueOptions(parsedModels, (model) => toPaidOption(model, intelligenceScores, false))
    : [];

  return {
    visionModels: [...freeVision, ...paidVision],
    transferModels: [...freeTransfer, ...paidTransfer],
    ...(benchmarksUnavailable ? { benchmarksUnavailable: true } : {}),
  };
};
