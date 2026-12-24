// Provides receipt fixtures and OpenRouter boundary mocks shared by the receipt browser journeys.
import type { Page, Request } from '@playwright/test';

export const RECEIPT_IMAGE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

export const MODEL = {
  id: 'provider/shared:free',
  canonical_slug: 'provider/shared-snapshot',
  name: 'Shared Free Model',
  architecture: {
    input_modalities: ['text', 'image'],
    output_modalities: ['text'],
  },
  pricing: { prompt: '0', completion: '0', request: '0', image: '0' },
  supported_parameters: [],
  reasoning: {
    mandatory: false,
    supported_efforts: ['high', 'low', 'none'],
    default_enabled: false,
    default_effort: 'none',
  },
};

export const READY_RECEIPT_DB = {
  fromAccountOptionRows: [{ accountId: 11, name: 'Checking', amountCents: 1000, accountTypeId: 3 }],
  toAccountOptionRows: [{ accountId: 2, name: 'Spendings', amountCents: 0, accountTypeId: 2 }],
  categoryRows: [
    'Einkauf',
    'Lebensmittel',
    'Haushalt, Verbrauchsgüter, Reinigung',
    'Süßigkeiten',
    'Restaurant, Bar, Bäcker',
  ].map((name, index) => ({ categoryId: 20 + index, name })),
};

export const EXTRACTION = {
  status: 'ok',
  errorReason: null,
  storeName: 'Markt',
  receiptDate: '2026-07-31',
  receiptTotal: '3,50',
  items: [
    {
      index: 0,
      name: 'Brot',
      lineTotal: '3,50',
    },
  ],
};

export const DERIVATION = {
  status: 'ok',
  errorReason: null,
  buyplace: 'Markt',
  groups: [
    {
      name: 'Brot',
      categoryNames: ['Einkauf', 'Lebensmittel'],
      sourceItemIndexes: [0],
    },
  ],
};

export const installReadyReceiptConfiguration = async (page: Page): Promise<void> => {
  await page.addInitScript(() => {
    if (window.localStorage.getItem('conspectus.openRouterReceiptSettings')) return;
    window.localStorage.setItem(
      'conspectus.openRouterReceiptSettings',
      JSON.stringify({
        version: 2,
        settingsByAccountId: {
          'mock-home-account': {
            apiKey: 'sk-or-e2e-secret',
            visionModelId: 'provider/shared:free',
            transferModelId: 'provider/shared:free',
            transferRulesOverride: null,
            visionReasoning: {
              modelId: 'provider/shared:free',
              capabilities: { mandatory: false, supportedEfforts: ['high', 'low', 'none'] },
            },
            transferReasoning: {
              modelId: 'provider/shared:free',
              capabilities: { mandatory: false, supportedEfforts: ['high', 'low', 'none'] },
            },
          },
        },
      }),
    );
  });
};

export const SPEECH_MODEL_ID = 'microsoft/mai-transcribe-2.5';

export const installSpeechCatalogRoute = (page: Page): Promise<void> =>
  page.route(/\/api\/v1\/models\/user\?output_modalities=transcription$/u, (route) =>
    route.fulfill({
      status: route.request().method() === 'OPTIONS' ? 204 : 200,
      contentType: 'application/json',
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'authorization,content-type',
        'Access-Control-Allow-Methods': 'GET,OPTIONS',
      },
      body: JSON.stringify({
        data: [
          {
            id: SPEECH_MODEL_ID,
            name: 'Microsoft AI: MAI-Transcribe 2.5',
            pricing: { prompt: '0.1', completion: '0' },
          },
          {
            id: 'mistralai/voxtral-mini-transcribe-3-1',
            name: 'Mistral: Voxtral Mini Transcribe 3.1',
            pricing: { prompt: '0.0000583333', completion: '0' },
          },
          {
            id: 'fish-audio/transcribe-2-pro:free',
            name: 'Fish Audio: Transcribe 2 Pro (free)',
            pricing: { prompt: '0', completion: '0' },
          },
        ],
      }),
    }),
  );

export const installReceiptAnalysisRoutes = async (
  page: Page,
  completionBodies: readonly unknown[],
  firstStageGate?: Promise<void>,
  secondStageGate?: Promise<void>,
): Promise<{ readonly catalogRequests: Request[]; readonly completionRequests: Request[] }> => {
  const catalogRequests: Request[] = [];
  const completionRequests: Request[] = [];

  await installSpeechCatalogRoute(page);
  await page.route('https://openrouter.ai/api/v1/models/user', async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Headers': 'authorization,content-type',
          'Access-Control-Allow-Methods': 'GET,OPTIONS',
        },
      });
      return;
    }
    catalogRequests.push(request);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify({ data: [MODEL] }),
    });
  });

  await page.route('https://openrouter.ai/api/v1/chat/completions', async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Headers': 'authorization,content-type',
          'Access-Control-Allow-Methods': 'POST,OPTIONS',
        },
      });
      return;
    }

    completionRequests.push(request);
    if (completionRequests.length === 1) await firstStageGate;
    if (completionRequests.length === 2) await secondStageGate;
    const response = completionBodies[completionRequests.length - 1] ?? completionBodies.at(-1);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify({
        choices: [
          {
            finish_reason: 'stop',
            message: { role: 'assistant', content: JSON.stringify(response) },
          },
        ],
      }),
    });
  });

  return { catalogRequests, completionRequests };
};
