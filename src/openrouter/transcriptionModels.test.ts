// Verifies the qualification, price and billing-unit filter for speech-to-text models.
import { describe, expect, it } from 'vitest';

import { parseOpenRouterTranscriptionModels } from './transcriptionModels';

const model = (id: string, prompt: string, completion = '0') => ({
  id,
  pricing: { prompt, completion },
});

describe('parseOpenRouterTranscriptionModels', () => {
  it('lists available qualified models in recommendation order with comparable hourly prices', () => {
    const models = parseOpenRouterTranscriptionModels({
      data: [
        model('fish-audio/transcribe-2-pro:free', '0'),
        model('cohere/transcribe-2', '0.000025'),
        model('unknown/speech-model', '0.00001'),
        model('microsoft/mai-transcribe-2.5', '0.1'),
      ],
    });

    expect(models?.map(({ id, pricePerHour }) => [id, Number(pricePerHour.toFixed(2))])).toEqual([
      ['microsoft/mai-transcribe-2.5', 0.1],
      ['cohere/transcribe-2', 0.09],
      ['fish-audio/transcribe-2-pro:free', 0],
    ]);
  });

  it('drops qualified models that bill per token or lack a price', () => {
    expect(
      parseOpenRouterTranscriptionModels({
        data: [
          model('elevenlabs/scribe-v3', '0.00000125', '0.000005'),
          { id: 'moondream/parakeet-ultra' },
        ],
      }),
    ).toEqual([]);
  });

  it('offers a qualified model only below 20 cents per hour', () => {
    const load = (prompt: string) =>
      parseOpenRouterTranscriptionModels({ data: [model('elevenlabs/scribe-v3', prompt)] });

    // 20 cents per hour, rounded down and up per second.
    expect(load('0.0000555555555')).toEqual([]);
    expect(load('0.0000555555555556')).toEqual([]);
    expect(load('0.000055')).toHaveLength(1);
  });

  it('distinguishes an unreadable catalog from an empty one', () => {
    expect(parseOpenRouterTranscriptionModels(undefined)).toBeUndefined();
    expect(parseOpenRouterTranscriptionModels({ data: [] })).toEqual([]);
  });
});
