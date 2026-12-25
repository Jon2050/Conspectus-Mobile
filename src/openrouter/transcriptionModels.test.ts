// Verifies the quality, price and billing-unit filter for speech-to-text models.
import { describe, expect, it } from 'vitest';

import { parseOpenRouterTranscriptionModels } from './transcriptionModels';

const model = (id: string, prompt: string, completion = '0') => ({
  id,
  name: `Provider: Name ${id}`,
  pricing: { prompt, completion },
});

describe('parseOpenRouterTranscriptionModels', () => {
  it('lists qualified models in recommendation order with comparable hourly prices', () => {
    const models = parseOpenRouterTranscriptionModels({
      data: [
        model('fish-audio/transcribe-2-pro:free', '0'),
        model('mistralai/voxtral-mini-transcribe-3-1', '0.0000583333'),
        model('unknown/speech-model', '0.00001'),
        model('microsoft/mai-transcribe-2.5', '0.1'),
      ],
    });

    expect(models?.map(({ id, pricePerHour }) => [id, Number(pricePerHour.toFixed(2))])).toEqual([
      ['microsoft/mai-transcribe-2.5', 0.1],
      ['mistralai/voxtral-mini-transcribe-3-1', 0.21],
      ['fish-audio/transcribe-2-pro:free', 0],
    ]);
    expect(models?.[0]?.name).toBe('Name microsoft/mai-transcribe-2.5');
  });

  it('drops qualified models that became too expensive, bill per token or lack a price', () => {
    expect(
      parseOpenRouterTranscriptionModels({
        data: [
          model('microsoft/mai-transcribe-2.5', '0.36'),
          model('cohere/transcribe-2', '0.0001'),
          model('elevenlabs/scribe-v3', '0.00000125', '0.000005'),
          { id: 'moondream/parakeet-ultra', name: 'Parakeet Ultra' },
        ],
      }),
    ).toEqual([]);
  });

  it('keeps a model priced exactly at the limit despite per-second rounding', () => {
    expect(
      parseOpenRouterTranscriptionModels({
        data: [model('assemblyai/universal-3-6-pro', '0.0000833333333')],
      }),
    ).toHaveLength(1);
  });

  it('distinguishes an unreadable catalog from an empty one', () => {
    expect(parseOpenRouterTranscriptionModels(undefined)).toBeUndefined();
    expect(parseOpenRouterTranscriptionModels({ data: [] })).toEqual([]);
  });
});
