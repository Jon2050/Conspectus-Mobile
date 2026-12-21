// Verifies free-model filtering and benchmark-filtered paid model rules for both receipt roles.
import { describe, expect, it } from 'vitest';

import {
  OpenRouterCatalogResponseError,
  parseOpenRouterCompatibleModelCatalog,
} from './modelCatalog';

const model = (id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  id,
  canonical_slug: `${id}-snapshot`,
  name: `Name ${id}`,
  architecture: {
    input_modalities: ['text'],
    output_modalities: ['text'],
  },
  pricing: {
    prompt: '0',
    completion: '0.000',
  },
  supported_parameters: [],
  ...overrides,
});

const benchmarks = (
  entries: readonly { slug: string; score: number | null; source?: string }[],
) => ({
  data: entries.map((entry) => ({
    source: entry.source ?? 'artificial-analysis',
    model_permaslug: entry.slug,
    intelligence_index: entry.score,
  })),
});

describe('parseOpenRouterCompatibleModelCatalog', () => {
  it('returns empty role lists when catalog is empty and marks missing benchmarks', () => {
    expect(parseOpenRouterCompatibleModelCatalog({ data: [] })).toEqual({
      visionModels: [],
      transferModels: [],
      benchmarksUnavailable: true,
    });
    expect(parseOpenRouterCompatibleModelCatalog({ data: [] }, { data: [] })).toEqual({
      visionModels: [],
      transferModels: [],
    });
  });

  it('includes paid models meeting 5:1 blended cost <= $0.15/1M and AA >= 35 after free models', () => {
    const catalog = parseOpenRouterCompatibleModelCatalog(
      {
        data: [
          model('provider/free:free', {
            name: 'Zebra Free',
            architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
          }),
          model('mistralai/mistral-5-flash', {
            canonical_slug: 'mistralai/mistral-5-flash-20261217',
            name: 'Mistral 5 Flash',
            architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
            pricing: { prompt: '0.000000084', completion: '0.00000024' },
            reasoning: { mandatory: true, supported_efforts: ['max', 'high', 'low'] },
          }),
          model('deepseek/deepseek-v4.1-flash-1214', {
            canonical_slug: 'deepseek/deepseek-v4.1-flash-20261214',
            name: 'DeepSeek V4.1 Flash',
            architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
            pricing: { prompt: '0.000000034', completion: '0.0000006' },
            reasoning: { mandatory: false, supported_efforts: ['max', 'high', 'low', 'none'] },
          }),
          model('provider/too-low-aa', {
            canonical_slug: 'provider/too-low-aa-snap',
            architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
            pricing: { prompt: '0.00000005', completion: '0.0000001' },
          }),
          model('provider/too-expensive', {
            canonical_slug: 'provider/too-expensive-snap',
            architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
            pricing: { prompt: '0.0000001', completion: '0.0000005' },
          }),
          model('provider/text-only-paid', {
            canonical_slug: 'provider/text-only-paid-snap',
            name: 'Alpha Text Paid',
            architecture: { input_modalities: ['text'], output_modalities: ['text'] },
            pricing: { prompt: '0.00000005', completion: '0.0000001' },
          }),
        ],
      },
      benchmarks([
        { slug: 'mistralai/mistral-5-flash-20261217', score: 37 },
        { slug: 'deepseek/deepseek-v4.1-flash-20261214', score: 38 },
        { slug: 'provider/too-low-aa-snap', score: 34 },
        { slug: 'provider/too-expensive-snap', score: 50 },
        { slug: 'provider/text-only-paid-snap', score: 36 },
      ]),
    );

    expect(catalog.visionModels.map((option) => option.id)).toEqual([
      'provider/free:free',
      'deepseek/deepseek-v4.1-flash-1214',
      'mistralai/mistral-5-flash',
    ]);
    expect(catalog.transferModels.map((option) => option.id)).toEqual([
      'provider/free:free',
      'provider/text-only-paid',
      'deepseek/deepseek-v4.1-flash-1214',
      'mistralai/mistral-5-flash',
    ]);
    expect(catalog.visionModels[1]).toMatchObject({
      paid: true,
      intelligenceIndex: 38,
    });
    expect(catalog.visionModels[1]?.blendedCostPerMillion).toBeCloseTo((5 * 0.034 + 0.6) / 6, 8);
    expect(catalog.visionModels[2]).toMatchObject({
      paid: true,
      intelligenceIndex: 37,
    });
    expect(catalog.visionModels[2]?.blendedCostPerMillion).toBeCloseTo((5 * 0.084 + 0.24) / 6, 8);
  });

  it('excludes batch, tee, alias, duplicate-benchmark, surcharge, and multimodal-output paid models', () => {
    const validPricing = { prompt: '0.00000005', completion: '0.0000001' };
    const visionArch = { input_modalities: ['text', 'image'], output_modalities: ['text'] };
    const catalog = parseOpenRouterCompatibleModelCatalog(
      {
        data: [
          model('provider/ok', {
            canonical_slug: 'ok-snap',
            architecture: visionArch,
            pricing: validPricing,
          }),
          model('provider/ok:batch', {
            canonical_slug: 'ok-snap',
            architecture: visionArch,
            pricing: validPricing,
          }),
          model('provider/ok:tee', {
            canonical_slug: 'ok-snap',
            architecture: visionArch,
            pricing: validPricing,
          }),
          model('~provider/latest', {
            canonical_slug: 'ok-snap',
            architecture: visionArch,
            pricing: validPricing,
          }),
          model('openrouter/auto', {
            canonical_slug: 'ok-snap',
            architecture: visionArch,
            pricing: validPricing,
          }),
          model('provider/dup', {
            canonical_slug: 'dup-snap',
            architecture: visionArch,
            pricing: validPricing,
          }),
          model('provider/req-fee', {
            canonical_slug: 'ok-snap',
            architecture: visionArch,
            pricing: { ...validPricing, request: '0.01' },
          }),
          model('provider/img-fee', {
            canonical_slug: 'ok-snap',
            architecture: visionArch,
            pricing: { ...validPricing, image: '0.001' },
          }),
          model('provider/audio-out', {
            canonical_slug: 'ok-snap',
            architecture: {
              input_modalities: ['text', 'image'],
              output_modalities: ['text', 'audio'],
            },
            pricing: validPricing,
          }),
          model('provider/exact-limit', {
            canonical_slug: 'ok-snap',
            architecture: visionArch,
            pricing: { prompt: '0.00000015', completion: '0.00000015' },
          }),
        ],
      },
      benchmarks([
        { slug: 'ok-snap', score: 35 },
        { slug: 'dup-snap', score: 40 },
        { slug: 'dup-snap', score: 41 },
      ]),
    );

    expect(catalog.visionModels.map((option) => option.id)).toEqual([
      'provider/exact-limit',
      'provider/ok',
    ]);
    expect(catalog.transferModels.map((option) => option.id)).toEqual([
      'provider/exact-limit',
      'provider/img-fee',
      'provider/ok',
    ]);
  });

  it('treats non-empty malformed benchmark arrays as unavailable and allows null scores', () => {
    const freeVision = model('provider/free-vision:free', {
      architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
    });
    const paid = model('provider/paid', {
      canonical_slug: 'paid-snap',
      architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
      pricing: { prompt: '0.00000005', completion: '0.0000001' },
    });

    for (const malformed of [
      { data: [{ unexpected: true }] },
      {
        data: [
          {
            source: 'artificial-analysis',
            model_permaslug: 'paid-snap',
            intelligence_index: 'high',
          },
        ],
      },
    ]) {
      expect(
        parseOpenRouterCompatibleModelCatalog({ data: [freeVision, paid] }, malformed)
          .benchmarksUnavailable,
      ).toBe(true);
    }

    const unscored = parseOpenRouterCompatibleModelCatalog(
      { data: [freeVision, paid] },
      {
        data: [
          {
            source: 'artificial-analysis',
            model_permaslug: 'paid-snap',
            intelligence_index: null,
          },
        ],
      },
    );
    expect(unscored.benchmarksUnavailable).toBeUndefined();
    expect(unscored.visionModels.map((option) => option.id)).toEqual(['provider/free-vision:free']);
  });

  it('keeps free models unfiltered by AA index and marks malformed benchmark payload unavailable', () => {
    const freeVision = model('provider/free-vision:free', {
      architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
    });
    const paid = model('provider/paid', {
      canonical_slug: 'paid-snap',
      architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
      pricing: { prompt: '0.00000005', completion: '0.0000001' },
    });

    const catalog = parseOpenRouterCompatibleModelCatalog(
      { data: [freeVision, paid] },
      { invalid: true },
    );

    expect(catalog).toEqual({
      visionModels: [
        {
          id: 'provider/free-vision:free',
          name: 'Name provider/free-vision:free',
          label: 'Name provider/free-vision:free — provider/free-vision:free',
        },
      ],
      transferModels: [
        {
          id: 'provider/free-vision:free',
          name: 'Name provider/free-vision:free',
          label: 'Name provider/free-vision:free — provider/free-vision:free',
        },
      ],
      benchmarksUnavailable: true,
    });
  });

  it('excludes confirmed free harness-only variants while retaining other eligible models and reasoning metadata', () => {
    const catalog = parseOpenRouterCompatibleModelCatalog(
      {
        data: [
          model('thinkingmachines/inkling:free'),
          model('thinkingmachines/inkling-small:free'),
          model('provider/text:free', {
            reasoning: {
              mandatory: true,
              supported_efforts: ['max', 'low'],
              default_effort: 'max',
            },
          }),
        ],
      },
      { data: [] },
    );
    expect(catalog.transferModels.map((option) => option.id)).toEqual(['provider/text:free']);
    expect(catalog.transferModels[0]?.reasoning).toMatchObject({
      mandatory: true,
      supportedEfforts: ['low', 'max'],
      defaultEffort: 'max',
    });
  });

  it('derives independent role options and permits one eligible model in both roles', () => {
    const sharedModel = model('provider/shared:free', {
      name: 'Shared Free',
      architecture: {
        input_modalities: ['text', 'image'],
        output_modalities: ['text'],
      },
      pricing: {
        prompt: 0,
        completion: '0',
        request: '0.0',
        image: '0',
      },
      supported_parameters: ['structured_outputs'],
    });

    const catalog = parseOpenRouterCompatibleModelCatalog({ data: [sharedModel] }, { data: [] });

    expect(catalog.visionModels).toEqual([
      {
        id: 'provider/shared:free',
        name: 'Shared Free',
        label: 'Shared Free — provider/shared:free',
      },
    ]);
    expect(catalog.transferModels).toEqual(catalog.visionModels);
  });

  it('accepts omitted optional request and image surcharge fields in current free entries', () => {
    const catalog = parseOpenRouterCompatibleModelCatalog(
      {
        data: [
          model('provider/vision:free', {
            architecture: {
              input_modalities: ['image'],
              output_modalities: ['text'],
            },
          }),
          model('provider/text:free', {
            supported_parameters: ['structured_outputs'],
          }),
        ],
      },
      { data: [] },
    );

    expect(catalog.visionModels.map(({ id }) => id)).toEqual(['provider/vision:free']);
    expect(catalog.transferModels.map(({ id }) => id)).toEqual(['provider/text:free']);
  });

  it('rejects malformed-price, capability-mismatched, and automatic router entries', () => {
    const catalog = parseOpenRouterCompatibleModelCatalog(
      {
        data: [
          model('provider/paid-prompt:free', {
            pricing: { prompt: '0.01', completion: '0', request: '0', image: '0' },
            architecture: { input_modalities: ['image'], output_modalities: ['text'] },
          }),
          model('provider/paid-completion:free', {
            pricing: { prompt: '0', completion: '1e-6' },
            supported_parameters: ['structured_outputs'],
          }),
          model('provider/underflow-price:free', {
            pricing: { prompt: '1e-999', completion: '0' },
            supported_parameters: ['structured_outputs'],
          }),
          model('provider/paid-request:free', {
            pricing: { prompt: '0', completion: '0', request: '0.1' },
            supported_parameters: ['structured_outputs'],
          }),
          model('provider/paid-image:free', {
            pricing: { prompt: '0', completion: '0', image: 1 },
            architecture: { input_modalities: ['image'], output_modalities: ['text'] },
          }),
          model('provider/malformed:free', {
            pricing: { prompt: '', completion: '0' },
            supported_parameters: ['structured_outputs'],
          }),
          model('provider/no-text-output:free', {
            architecture: { input_modalities: ['image'], output_modalities: ['image'] },
          }),
          model('openrouter/free', {
            architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
            supported_parameters: ['structured_outputs'],
          }),
        ],
      },
      { data: [] },
    );

    expect(catalog).toEqual({ visionModels: [], transferModels: [] });
  });

  it('accepts free models without canonical versions, benchmarks or structured-output metadata', () => {
    const catalog = parseOpenRouterCompatibleModelCatalog(
      {
        data: [
          model('plain:free', {
            canonical_slug: undefined,
            architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
            benchmarks: { artificial_analysis: { intelligence_index: 1 } },
          }),
        ],
      },
      { data: [] },
    );
    expect(catalog.transferModels.map(({ id }) => id)).toEqual(['plain:free']);
    expect(catalog.visionModels).toEqual(catalog.transferModels);
  });

  it('requires an explicit free catalog variant for zero-priced models', () => {
    const architecture = { input_modalities: ['text', 'image'], output_modalities: ['text'] };
    const catalog = parseOpenRouterCompatibleModelCatalog(
      {
        data: [
          model('provider/unmarked', { architecture }),
          model('provider/free-in-name', { architecture }),
          model('provider/model:free:online', { architecture }),
          model('provider/declared:free', { architecture }),
        ],
      },
      { data: [] },
    );
    expect(catalog.transferModels.map(({ id }) => id)).toEqual(['provider/declared:free']);
    expect(catalog.visionModels).toEqual(catalog.transferModels);
  });

  it('rejects additional output modalities even when all declared prices are zero', () => {
    const entries = ['audio', 'image', 'video', 'unknown'].map((modality) =>
      model(`provider/${modality}:free`, {
        architecture: {
          input_modalities: ['text', 'image'],
          output_modalities: ['text', modality],
        },
      }),
    );
    expect(parseOpenRouterCompatibleModelCatalog({ data: entries }, { data: [] })).toEqual({
      visionModels: [],
      transferModels: [],
    });
  });

  it('normalizes text-only output while allowing unused input capabilities', () => {
    const catalog = parseOpenRouterCompatibleModelCatalog(
      {
        data: [
          model('provider/multimodal-input:free', {
            architecture: {
              input_modalities: ['text', 'image', 'audio'],
              output_modalities: [' TEXT ', 'text'],
            },
          }),
        ],
      },
      { data: [] },
    );
    expect(catalog.transferModels.map(({ id }) => id)).toEqual(['provider/multimodal-input:free']);
    expect(catalog.visionModels).toEqual(catalog.transferModels);
  });

  it('accepts textual zero formats without treating underflowing nonzero decimals as free', () => {
    const catalog = parseOpenRouterCompatibleModelCatalog(
      {
        data: [
          model('provider/zero-exponent:free', {
            pricing: { prompt: '-0.000e+999', completion: '.0', request: '+0e-10' },
            supported_parameters: ['structured_outputs'],
          }),
          model('provider/tiny-decimal:free', {
            pricing: {
              prompt: '0.0000000000000000000000000000000000000000000000000000000000000000000001',
              completion: '0',
            },
            supported_parameters: ['structured_outputs'],
          }),
        ],
      },
      { data: [] },
    );

    expect(catalog.transferModels.map(({ id }) => id)).toEqual(['provider/zero-exponent:free']);
  });

  it('sorts by readable name and deduplicates exact model IDs', () => {
    const eligible = (id: string, name: string) =>
      model(id, {
        name,
        supported_parameters: ['structured_outputs'],
      });

    const catalog = parseOpenRouterCompatibleModelCatalog(
      {
        data: [
          eligible('provider/z:free', 'Zulu'),
          eligible('provider/a:free', 'Alpha'),
          eligible('provider/a:free', 'Duplicate'),
        ],
      },
      { data: [] },
    );

    expect(catalog.transferModels.map(({ id }) => id)).toEqual([
      'provider/a:free',
      'provider/z:free',
    ]);
  });

  it('ignores malformed entries but rejects a malformed catalog envelope', () => {
    expect(
      parseOpenRouterCompatibleModelCatalog(
        {
          data: [null, {}, model('provider/plain', { name: '' })],
        },
        { data: [] },
      ),
    ).toEqual({
      visionModels: [],
      transferModels: [],
    });

    expect(() => parseOpenRouterCompatibleModelCatalog({ data: null })).toThrow(
      OpenRouterCatalogResponseError,
    );
  });
});
