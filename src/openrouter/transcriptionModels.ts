// Filters the live speech-to-text catalog by measured German quality, speed and current price.

export interface OpenRouterTranscriptionModelOption {
  readonly id: string;
  readonly name: string;
  /** USD per hour of audio; zero for free models. */
  readonly pricePerHour: number;
  /** Median response time of a short dictation in the qualification run. */
  readonly typicalSeconds: number;
}

const MAX_PRICE_PER_HOUR = 0.3;
const PRICE_EPSILON = 1e-6;

// OpenRouter publishes no speech benchmark, so quality and speed come from our own run on 2026-12-24:
// synthetic noisy German dictations with hesitations, self-corrections, amounts, shop and account names.
// Listed models made no meaning-changing mistake; the order is the recommendation. See
// docs/reviews/2026-12-25-dictation-model-qualification.md for all results.
const QUALIFIED_MODEL_SECONDS: ReadonlyMap<string, number> = new Map([
  ['microsoft/mai-transcribe-2.5', 0.6],
  ['mistralai/voxtral-mini-transcribe-3-1', 0.6],
  ['mistralai/voxtral-small-transcribe-3-1', 0.7],
  ['assemblyai/universal-3-6-pro', 0.6],
  ['cohere/transcribe-2', 0.8],
  ['moondream/parakeet-ultra', 0.8],
  ['nvidia/parakeet-tdt-0.6b-v3', 0.8],
  ['elevenlabs/scribe-v3', 1],
  ['fish-audio/transcribe-2-pro:free', 1.5],
]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const readPrice = (value: unknown): number | null => {
  const price = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof price === 'number' && Number.isFinite(price) && price >= 0 ? price : null;
};

/** "Microsoft AI: MAI-Transcribe 2.5" is cut off before price and speed on a phone. */
const withoutProvider = (name: string): string => name.replace(/^[^:]+:\s*/u, '').trim();

/**
 * The catalog mixes billing units without naming them: most providers bill per second, Azure bills
 * per hour. No provider charges a cent per second, so larger values are hourly prices. Models with a
 * completion price bill per token and cannot be compared.
 */
const readPricePerHour = (pricing: unknown): number | null => {
  if (!isRecord(pricing) || readPrice(pricing.completion) !== 0) return null;
  const price = readPrice(pricing.prompt);
  if (price === null) return null;
  return price >= 0.01 ? price : price * 3600;
};

export const parseOpenRouterTranscriptionModels = (
  payload: unknown,
): readonly OpenRouterTranscriptionModelOption[] | undefined => {
  if (!isRecord(payload) || !Array.isArray(payload.data)) return undefined;
  const models: readonly unknown[] = payload.data;

  return [...QUALIFIED_MODEL_SECONDS].flatMap(([id, typicalSeconds]) => {
    const model = models.find((entry) => isRecord(entry) && entry.id === id);
    if (!isRecord(model) || typeof model.name !== 'string') return [];
    const pricePerHour = readPricePerHour(model.pricing);
    return pricePerHour === null || pricePerHour > MAX_PRICE_PER_HOUR + PRICE_EPSILON
      ? []
      : [{ id, name: withoutProvider(model.name), pricePerHour, typicalSeconds }];
  });
};
