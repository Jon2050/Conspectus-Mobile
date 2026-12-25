// Filters the live speech-to-text catalog by our own test results and the current price.

export interface OpenRouterTranscriptionModelOption {
  readonly id: string;
  readonly name: string;
  /** USD per hour of audio; zero for free models. */
  readonly pricePerHour: number;
  /** Median response time of a short dictation in our tests. */
  readonly typicalSeconds: number;
}

/** Exclusive limit; the margin absorbs hourly prices that the catalog rounds per second. */
const PRICE_LIMIT_PER_HOUR = 0.2;
const PRICE_EPSILON = 1e-6;

// OpenRouter publishes no speech benchmark, so this lists only models that passed all of our own German
// tests, in order of recommendation. docs/Dictation-Model-Testing.md records every tested model and how
// to test another one. Models above the price limit stay listed and are offered once their price drops.
const QUALIFIED_MODELS: readonly Omit<OpenRouterTranscriptionModelOption, 'pricePerHour'>[] = [
  { id: 'microsoft/mai-transcribe-2.5', name: 'MAI-Transcribe 2.5', typicalSeconds: 0.6 },
  { id: 'mistralai/voxtral-mini-transcribe-3-1', name: 'Voxtral Mini 3.1', typicalSeconds: 0.6 },
  { id: 'mistralai/voxtral-small-transcribe-3-1', name: 'Voxtral Small 3.1', typicalSeconds: 0.7 },
  { id: 'assemblyai/universal-3-6-pro', name: 'AssemblyAI Universal 3.6', typicalSeconds: 0.6 },
  { id: 'cohere/transcribe-2', name: 'Cohere Transcribe 2', typicalSeconds: 0.8 },
  { id: 'moondream/parakeet-ultra', name: 'Parakeet Ultra', typicalSeconds: 0.8 },
  { id: 'nvidia/parakeet-tdt-0.6b-v3', name: 'Parakeet TDT v3', typicalSeconds: 0.8 },
  { id: 'elevenlabs/scribe-v3', name: 'ElevenLabs Scribe v3', typicalSeconds: 1 },
  { id: 'fish-audio/transcribe-2-pro:free', name: 'Fish Audio 2 Pro', typicalSeconds: 1.5 },
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const readPrice = (value: unknown): number | null => {
  const price = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof price === 'number' && Number.isFinite(price) && price >= 0 ? price : null;
};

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
  const available: readonly unknown[] = payload.data;

  return QUALIFIED_MODELS.flatMap((qualified) => {
    const model = available.find((entry) => isRecord(entry) && entry.id === qualified.id);
    const pricePerHour = isRecord(model) ? readPricePerHour(model.pricing) : null;
    return pricePerHour === null || pricePerHour >= PRICE_LIMIT_PER_HOUR - PRICE_EPSILON
      ? []
      : [{ ...qualified, pricePerHour }];
  });
};
