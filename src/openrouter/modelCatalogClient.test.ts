// Verifies authenticated no-store catalog and benchmark requests with free-only fallback.
import { describe, expect, it, vi } from 'vitest';

import {
  OPENROUTER_INTELLIGENCE_BENCHMARKS_URL,
  OPENROUTER_TRANSCRIPTION_MODELS_URL,
  OPENROUTER_USER_MODELS_URL,
  OpenRouterCatalogError,
  createOpenRouterModelCatalogClient,
} from './modelCatalogClient';

const catalogResponse = (): Response =>
  new Response(
    JSON.stringify({
      data: [
        {
          id: 'provider/model:free',
          canonical_slug: 'provider/model-snapshot',
          name: 'Free Model',
          architecture: { input_modalities: ['text'], output_modalities: ['text'] },
          pricing: { prompt: '0', completion: '0' },
          supported_parameters: ['structured_outputs'],
        },
        {
          id: 'provider/paid',
          canonical_slug: 'provider/paid-snapshot',
          name: 'Paid Model',
          architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
          pricing: { prompt: '0.00000007', completion: '0.00000035' },
        },
      ],
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );

const benchmarksResponse = (): Response =>
  new Response(
    JSON.stringify({
      data: [
        {
          source: 'artificial-analysis',
          model_permaslug: 'provider/paid-snapshot',
          intelligence_index: 37,
        },
      ],
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );

describe('createOpenRouterModelCatalogClient', () => {
  it('aborts pending requests with the caller and never retries', async () => {
    const fetchMock = vi.fn<typeof fetch>(() => new Promise(() => {}));
    const controller = new AbortController();
    const request = createOpenRouterModelCatalogClient({ fetch: fetchMock }).load(
      'secret',
      controller.signal,
    );
    const rejected = expect(request).rejects.toMatchObject({ code: 'aborted' });
    controller.abort();
    await rejected;
    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (const [, init] of fetchMock.mock.calls) expect(init?.signal?.aborted).toBe(true);
  });

  it('uses a default 5-second deadline without retrying', async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi.fn<typeof fetch>(() => new Promise(() => {}));
      const request = createOpenRouterModelCatalogClient({ fetch: fetchMock }).load('secret');
      const assertion = expect(request).rejects.toMatchObject({ code: 'timeout' });
      await vi.advanceTimersByTimeAsync(4_999);
      expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(false);
      expect(fetchMock.mock.calls[1]?.[1]?.signal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await assertion;
      expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
      expect(fetchMock.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('degrades to free models when only benchmarks hangs past the 5-second deadline', async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi.fn<typeof fetch>((url) =>
        String(url) === OPENROUTER_INTELLIGENCE_BENCHMARKS_URL
          ? new Promise(() => {})
          : Promise.resolve(catalogResponse()),
      );
      const request = createOpenRouterModelCatalogClient({ fetch: fetchMock }).load('secret');
      await vi.advanceTimersByTimeAsync(5_000);
      await expect(request).resolves.toEqual({
        visionModels: [],
        transferModels: [
          {
            id: 'provider/model:free',
            name: 'Free Model',
            label: 'Free Model — provider/model:free',
          },
        ],
        benchmarksUnavailable: true,
        transcriptionModels: [],
      });
      const benchmarksCall = fetchMock.mock.calls.find(
        ([url]) => String(url) === OPENROUTER_INTELLIGENCE_BENCHMARKS_URL,
      );
      expect(benchmarksCall?.[1]?.signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('bounds stalled response bodies and aborts the fetch signal without retry', async () => {
    vi.useFakeTimers();
    try {
      const response = new Response();
      vi.spyOn(response, 'json').mockImplementation(() => new Promise(() => {}));
      const fetchMock = vi.fn<typeof fetch>(async () => response);
      const request = createOpenRouterModelCatalogClient({ fetch: fetchMock, timeoutMs: 100 }).load(
        'secret',
      );
      const assertion = expect(request).rejects.toMatchObject({ code: 'timeout' });
      await vi.advanceTimersByTimeAsync(100);
      await assertion;
      expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends parallel bodyless authenticated GETs without caching or credentials', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (url) =>
      String(url) === OPENROUTER_INTELLIGENCE_BENCHMARKS_URL
        ? benchmarksResponse()
        : catalogResponse(),
    );
    const client = createOpenRouterModelCatalogClient({ fetch: fetchMock });

    await expect(client.load('  secret-api-key  ')).resolves.toMatchObject({
      visionModels: [{ id: 'provider/paid', paid: true, intelligenceIndex: 37 }],
      transferModels: [
        { id: 'provider/model:free' },
        { id: 'provider/paid', paid: true, intelligenceIndex: 37 },
      ],
    });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    const urls = fetchMock.mock.calls.map(([url]) => String(url)).sort();
    expect(urls).toEqual(
      [
        OPENROUTER_INTELLIGENCE_BENCHMARKS_URL,
        OPENROUTER_TRANSCRIPTION_MODELS_URL,
        OPENROUTER_USER_MODELS_URL,
      ].sort(),
    );
    for (const [url, init] of fetchMock.mock.calls) {
      expect(init).toMatchObject({
        method: 'GET',
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        headers: {
          Accept: 'application/json',
          Authorization: 'Bearer secret-api-key',
        },
      });
      expect(init).not.toHaveProperty('body');
      expect(String(url)).not.toContain('secret-api-key');
    }
  });

  it('loads speech models separately and reports them as unknown when that request fails', async () => {
    const speechResponse = () =>
      new Response(
        JSON.stringify({
          data: [
            {
              id: 'cohere/transcribe-2',
              name: 'Cohere: Transcribe 2',
              pricing: { prompt: '0.000025', completion: '0' },
            },
          ],
        }),
      );
    const load = (speech: () => Response) =>
      createOpenRouterModelCatalogClient({
        fetch: async (url) =>
          String(url) === OPENROUTER_TRANSCRIPTION_MODELS_URL ? speech() : catalogResponse(),
      }).load('secret-api-key');

    await expect(load(speechResponse)).resolves.toMatchObject({
      transcriptionModels: [{ id: 'cohere/transcribe-2' }],
    });
    const degraded = await load(() => new Response('down', { status: 503 }));
    expect(degraded.transferModels).toHaveLength(1);
    expect(degraded.transcriptionModels).toBeUndefined();
  });

  it('falls back to free models only when the benchmarks request fails', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (url) =>
      String(url) === OPENROUTER_INTELLIGENCE_BENCHMARKS_URL
        ? new Response('benchmarks down', { status: 503 })
        : catalogResponse(),
    );
    const client = createOpenRouterModelCatalogClient({ fetch: fetchMock });

    await expect(client.load('secret-api-key')).resolves.toEqual({
      visionModels: [],
      transferModels: [
        {
          id: 'provider/model:free',
          name: 'Free Model',
          label: 'Free Model — provider/model:free',
        },
      ],
      benchmarksUnavailable: true,
      transcriptionModels: [],
    });
  });

  it.each([401, 403])(
    'normalizes HTTP %s on the catalog endpoint as an invalid key without response details',
    async (status) => {
      const fetchMock = vi.fn<typeof fetch>(
        async () => new Response('secret-api-key echoed by provider', { status }),
      );
      const client = createOpenRouterModelCatalogClient({ fetch: fetchMock });

      const error = await client.load('secret-api-key').catch((caught: unknown) => caught);

      expect(error).toMatchObject({ code: 'invalid_key', status });
      expect(JSON.stringify(error)).not.toContain('secret-api-key');
    },
  );

  it('normalizes provider, network, and invalid-response failures without retaining causes', async () => {
    const providerClient = createOpenRouterModelCatalogClient({
      fetch: vi.fn<typeof fetch>(
        async () => new Response('provider leaked secret-api-key', { status: 503 }),
      ),
    });
    const networkClient = createOpenRouterModelCatalogClient({
      fetch: vi.fn<typeof fetch>(async () => {
        throw new Error('network leaked secret-api-key');
      }),
    });
    const invalidClient = createOpenRouterModelCatalogClient({
      fetch: vi.fn<typeof fetch>(async () => new Response('{', { status: 200 })),
    });

    await expect(providerClient.load('secret-api-key')).rejects.toMatchObject({
      code: 'provider_error',
      status: 503,
    });
    await expect(networkClient.load('secret-api-key')).rejects.toMatchObject({
      code: 'network_error',
      status: null,
    });
    await expect(invalidClient.load('secret-api-key')).rejects.toMatchObject({
      code: 'invalid_response',
      status: 200,
    });
  });

  it('rejects an empty key before issuing a request', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => catalogResponse());
    const client = createOpenRouterModelCatalogClient({ fetch: fetchMock });

    await expect(client.load('  ')).rejects.toEqual(expect.any(OpenRouterCatalogError));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
