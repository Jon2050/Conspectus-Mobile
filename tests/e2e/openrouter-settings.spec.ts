// Covers live OpenRouter Settings validation, benchmarks fallback, reasoning selectors, and account isolation.
import { expect, test, type Page, type Request } from '@playwright/test';

import { appPath, installMockAuthClient, expandSettingsSections } from './support/app-test-harness';
import { installSpeechCatalogRoute } from './support/receipt-test-harness';

// Catalog mocks must remain effective after reload, including in WebKit.
// Service-worker lifecycle is exercised separately by the PWA suite.
test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });

interface CatalogReply {
  readonly status: number;
  readonly data?: readonly Record<string, unknown>[];
}

interface CatalogRouteCapture {
  readonly requests: Request[];
}

const sharedModel = {
  id: 'provider/shared:free',
  canonical_slug: 'provider/shared-snapshot',
  name: 'Shared Free Model',
  architecture: {
    input_modalities: ['text', 'image'],
    output_modalities: ['text'],
  },
  pricing: { prompt: '0', completion: '0' },
  supported_parameters: [],
};

const paidModel = {
  id: 'mistralai/mistral-5-flash',
  canonical_slug: 'mistralai/mistral-5-flash-20261217',
  name: 'Mistral: Mistral 5 Flash',
  architecture: {
    input_modalities: ['text', 'image'],
    output_modalities: ['text'],
  },
  pricing: { prompt: '0.000000084', completion: '0.00000024' },
  reasoning: { mandatory: true, supported_efforts: ['max', 'high', 'low'] },
};

const paidOptionalReasoningModel = {
  id: 'deepseek/deepseek-v4.1-flash-1214',
  canonical_slug: 'deepseek/deepseek-v4.1-flash-20261214',
  name: 'DeepSeek: DeepSeek V4.1 Flash 1214',
  architecture: {
    input_modalities: ['text', 'image'],
    output_modalities: ['text'],
  },
  pricing: { prompt: '0.000000034', completion: '0.0000006' },
  reasoning: { mandatory: false, supported_efforts: ['max', 'high', 'low', 'none'] },
};

const transferOnlyModel = {
  id: 'provider/text:free',
  canonical_slug: 'provider/text-snapshot',
  name: 'Text Free Model',
  architecture: {
    input_modalities: ['text'],
    output_modalities: ['text'],
  },
  pricing: { prompt: '0', completion: '0', request: '0' },
  supported_parameters: [],
};

const sharedTransferOnlyModel = {
  ...transferOnlyModel,
  id: 'provider/shared:free',
  canonical_slug: 'provider/shared-snapshot',
  name: 'Shared Free Model',
};

const visionOnlyModel = {
  id: 'provider/vision:free',
  canonical_slug: 'provider/vision-snapshot',
  name: 'Vision Free Model',
  architecture: {
    input_modalities: ['image'],
    output_modalities: ['text'],
  },
  pricing: { prompt: '0', completion: '0', request: '0', image: '0' },
  supported_parameters: [],
};

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization,content-type',
  'Access-Control-Allow-Methods': 'GET,OPTIONS',
};

const installCatalogRoute = async (
  page: Page,
  replies: readonly CatalogReply[],
): Promise<CatalogRouteCapture> => {
  const requests: Request[] = [];
  let responseIndex = 0;

  await installSpeechCatalogRoute(page);
  await page.route('https://openrouter.ai/api/v1/models/user', async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: CORS_HEADERS });
      return;
    }

    requests.push(request);
    const reply = replies[Math.min(responseIndex, replies.length - 1)] ?? { status: 500 };
    responseIndex += 1;
    await route.fulfill({
      status: reply.status,
      contentType: 'application/json',
      headers: CORS_HEADERS,
      body: JSON.stringify(reply.status === 200 ? { data: reply.data ?? [] } : { error: 'failed' }),
    });
  });

  return { requests };
};

const installBenchmarkRoute = async (
  page: Page,
  replies: CatalogReply | readonly CatalogReply[] = { status: 200, data: [] },
): Promise<CatalogRouteCapture> => {
  const requests: Request[] = [];
  const replyList = Array.isArray(replies) ? replies : [replies];
  let responseIndex = 0;

  await page.route('https://openrouter.ai/api/v1/benchmarks?**', async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: CORS_HEADERS });
      return;
    }

    requests.push(request);
    const reply = replyList[Math.min(responseIndex, replyList.length - 1)] ?? { status: 500 };
    responseIndex += 1;
    await route.fulfill({
      status: reply.status,
      contentType: 'application/json',
      headers: CORS_HEADERS,
      body: JSON.stringify(reply.status === 200 ? { data: reply.data ?? [] } : { error: 'failed' }),
    });
  });

  return { requests };
};

const openAuthenticatedSettings = async (page: Page): Promise<void> => {
  await installMockAuthClient(page, { startAuthenticated: true });
  await page.goto(appPath('#/settings'));
  await expandSettingsSections(page);
  await expect(page.getByTestId('openrouter-settings')).toBeVisible();
};

test('shows only free models unfiltered by AA index when benchmarks request fails', async ({
  page,
}) => {
  await installBenchmarkRoute(page, [
    {
      status: 200,
      data: [
        {
          source: 'artificial-analysis',
          model_permaslug: 'mistralai/mistral-5-flash-20261217',
          intelligence_index: 37,
        },
      ],
    },
    { status: 503 },
    {
      status: 200,
      data: [
        {
          source: 'artificial-analysis',
          model_permaslug: 'mistralai/mistral-5-flash-20261217',
          intelligence_index: 37,
        },
      ],
    },
  ]);
  await installCatalogRoute(page, [
    {
      status: 200,
      data: [
        sharedModel,
        transferOnlyModel,
        visionOnlyModel,
        paidModel,
        { ...sharedModel, id: 'provider/unmarked-zero-prices' },
        {
          ...sharedModel,
          id: 'provider/audio:free',
          architecture: {
            input_modalities: ['text', 'image'],
            output_modalities: ['text', 'audio'],
          },
        },
      ],
    },
  ]);
  await openAuthenticatedSettings(page);
  await page.getByTestId('openrouter-api-key-input').fill('sk-or-test-catalog');
  await page.getByTestId('openrouter-save-key-button').click();
  await expect(page.getByTestId('openrouter-key-configured')).toBeVisible();
  const vision = page.getByTestId('openrouter-vision-model');
  const text = page.getByTestId('openrouter-transfer-model');
  await vision.selectOption('mistralai/mistral-5-flash');
  await text.selectOption('mistralai/mistral-5-flash');
  await page.getByTestId('openrouter-vision-reasoning').selectOption('high');
  await expect(page.getByTestId('openrouter-configuration-status')).toContainText(
    'configuration is ready',
  );

  // Benchmarks outage on reload: only free models appear, configuration is not ready, saved paid choice is preserved.
  await page.reload();
  await expandSettingsSections(page);
  await expect(vision.locator('option')).toHaveText([
    'Select a compatible model',
    'Shared Free Model',
    'Vision Free Model',
  ]);
  await expect(text.locator('option')).toHaveText([
    'Select a compatible model',
    'Shared Free Model',
    'Text Free Model',
  ]);
  await expect(page.getByTestId('openrouter-vision-reasoning')).toHaveCount(0);
  await expect(page.getByTestId('openrouter-transfer-reasoning')).toHaveCount(0);
  await expect(page.getByTestId('openrouter-configuration-status')).toContainText('not ready');

  // Once benchmarks recover, the saved paid model and reasoning level reappear.
  await page.reload();
  await expandSettingsSections(page);
  await expect(vision).toHaveValue('mistralai/mistral-5-flash');
  await expect(text).toHaveValue('mistralai/mistral-5-flash');
  await expect(page.getByTestId('openrouter-vision-reasoning')).toHaveValue('high');
  await expect(page.getByTestId('openrouter-configuration-status')).toContainText(
    'configuration is ready',
  );
});

test('validates a write-only key, displays blended price and AA score, and configures roles', async ({
  page,
}) => {
  const apiKey = 'sk-or-test-browser-secret';
  const consoleMessages: string[] = [];
  page.on('console', (message) => consoleMessages.push(message.text()));
  const capture = await installCatalogRoute(page, [
    { status: 200, data: [sharedModel, paidModel] },
  ]);
  const benchCapture = await installBenchmarkRoute(page, {
    status: 200,
    data: [
      {
        source: 'artificial-analysis',
        model_permaslug: 'mistralai/mistral-5-flash-20261217',
        intelligence_index: 37,
      },
    ],
  });
  await openAuthenticatedSettings(page);

  const visionSelect = page.getByTestId('openrouter-vision-model');
  const transferSelect = page.getByTestId('openrouter-transfer-model');
  await expect(visionSelect).toBeDisabled();
  await expect(transferSelect).toBeDisabled();
  await expect(visionSelect.locator('option')).toHaveCount(1);
  await expect(page.getByTestId('openrouter-transfer-prompt-field')).toHaveCount(0);
  await expect(page.getByTestId('openrouter-privacy-disclosure')).toContainText(
    'Stage 1 sends the receipt image',
  );
  await expect(page.getByTestId('openrouter-privacy-disclosure')).toContainText(
    'does not force Zero Data Retention',
  );

  await page.getByTestId('openrouter-api-key-input').fill(apiKey);
  await page.getByTestId('openrouter-save-key-button').click();

  await expect(page.getByTestId('openrouter-key-configured')).toBeVisible();
  await expect(page.getByTestId('openrouter-api-key-input')).toHaveValue('');
  await expect(visionSelect).toBeEnabled();
  await expect(transferSelect).toBeEnabled();
  await expect(transferSelect.locator('option')).toHaveText([
    'Select a compatible model',
    'Shared Free Model',
    'Mistral: Mistral 5 Flash ($0.110/1M · AA 37)',
  ]);
  await expect(visionSelect.locator('option')).toHaveText([
    'Select a compatible model',
    'Shared Free Model',
    'Mistral: Mistral 5 Flash ($0.110/1M · AA 37)',
  ]);
  await expect(page.getByTestId('openrouter-model-filter-help')).not.toContainText('5:1');
  await expect(page.getByTestId('openrouter-model-filter-help')).not.toContainText('AA');
  await expect(page.getByTestId('openrouter-model-filter-help')).not.toContainText(
    'Artificial Analysis',
  );
  await expect(page.getByTestId('openrouter-transfer-prompt')).toHaveValue(
    /Einkaufsort\/Geschäft/u,
  );

  await visionSelect.selectOption('provider/shared:free');
  await transferSelect.selectOption('provider/shared:free');
  await expect(page.getByTestId('openrouter-configuration-status')).toContainText(
    'configuration is ready',
  );

  const prompt = page.getByTestId('openrouter-transfer-prompt');
  await prompt.fill('Custom group and category rules');
  await page.getByTestId('openrouter-reset-prompt-button').click();
  await expect(prompt).toHaveValue(/Einkaufsort\/Geschäft/u);

  expect(capture.requests).toHaveLength(1);
  expect(benchCapture.requests).toHaveLength(1);
  const catalogRequest = capture.requests[0];
  expect(catalogRequest?.method()).toBe('GET');
  expect(catalogRequest?.url()).toBe('https://openrouter.ai/api/v1/models/user');
  expect(catalogRequest?.headers().authorization).toBe(`Bearer ${apiKey}`);
  expect(catalogRequest?.postData()).toBeNull();
  expect(page.url()).not.toContain(apiKey);
  expect(await page.locator('body').innerText()).not.toContain(apiKey);
  expect(consoleMessages.join('\n')).not.toContain(apiKey);
});

test('persists custom rules, paid selections, and chosen reasoning levels across key changes and reload', async ({
  page,
}) => {
  const capture = await installCatalogRoute(page, [
    { status: 200, data: [transferOnlyModel, paidModel, paidOptionalReasoningModel] },
  ]);
  await installBenchmarkRoute(page, {
    status: 200,
    data: [
      {
        source: 'artificial-analysis',
        model_permaslug: 'mistralai/mistral-5-flash-20261217',
        intelligence_index: 37,
      },
      {
        source: 'artificial-analysis',
        model_permaslug: 'deepseek/deepseek-v4.1-flash-20261214',
        intelligence_index: 38,
      },
    ],
  });
  await openAuthenticatedSettings(page);
  await page.getByTestId('openrouter-api-key-input').fill('sk-or-paid-models');
  await page.getByTestId('openrouter-save-key-button').click();
  const vision = page.getByTestId('openrouter-vision-model');
  const text = page.getByTestId('openrouter-transfer-model');
  await expect(vision).toBeEnabled();
  await vision.selectOption('deepseek/deepseek-v4.1-flash-1214');
  await text.selectOption('mistralai/mistral-5-flash');

  const visionReasoning = page.getByTestId('openrouter-vision-reasoning');
  const transferReasoning = page.getByTestId('openrouter-transfer-reasoning');
  await expect(visionReasoning.locator('option')).toHaveText(['Off', 'Low', 'High']);
  await expect(visionReasoning).toHaveValue('none');
  await expect(transferReasoning.locator('option')).toHaveText(['Low', 'High', 'Max']);
  await expect(transferReasoning).toHaveValue('low');
  await visionReasoning.selectOption('low');
  await transferReasoning.selectOption('high');

  await expect(page.getByTestId('openrouter-configuration-status')).toContainText(
    'configuration is ready',
  );
  const rules = '  Meine Regeln\nObst vom Wochenmarkt immer [Eigene Kategorie].\n';
  const prompt = page.getByTestId('openrouter-transfer-prompt');
  await prompt.fill(rules);
  await prompt.blur();
  await page.getByTestId('openrouter-api-key-input').fill('sk-or-replacement-key');
  await page.getByTestId('openrouter-save-key-button').click();
  await expect(vision).toBeEnabled();
  await expect(prompt).toHaveValue(rules);
  await page.reload();
  await expandSettingsSections(page);
  await expect(vision).toHaveValue('deepseek/deepseek-v4.1-flash-1214');
  await expect(text).toHaveValue('mistralai/mistral-5-flash');
  await expect(visionReasoning).toHaveValue('low');
  await expect(transferReasoning).toHaveValue('high');
  await expect(prompt).toHaveValue(rules);
  await expect(page.getByTestId('openrouter-configuration-status')).toContainText(
    'configuration is ready',
  );
  expect(capture.requests).toHaveLength(3);
});

test('keeps model and prompt controls unavailable when OpenRouter rejects the key', async ({
  page,
}) => {
  const apiKey = 'sk-or-test-invalid-secret';
  const capture = await installCatalogRoute(page, [{ status: 401 }]);
  await installBenchmarkRoute(page, { status: 401 });
  await openAuthenticatedSettings(page);

  await page.getByTestId('openrouter-api-key-input').fill(apiKey);
  await page.getByTestId('openrouter-save-key-button').click();

  await expect(page.getByRole('alert')).toContainText('OpenRouter rejected this API key');
  await expect(page.getByTestId('openrouter-vision-model')).toBeDisabled();
  await expect(page.getByTestId('openrouter-transfer-model')).toBeDisabled();
  await expect(page.getByTestId('openrouter-transfer-prompt-field')).toHaveCount(0);
  await expect(page.getByTestId('openrouter-key-configured')).toHaveCount(0);
  expect(capture.requests).toHaveLength(1);
  expect(
    await page.evaluate(() => localStorage.getItem('conspectus.openRouterReceiptSettings')),
  ).toBeNull();
  expect(await page.locator('body').innerText()).not.toContain(apiKey);
});

test('shows empty-state notices when no free or filtered paid models exist', async ({ page }) => {
  await installCatalogRoute(page, [{ status: 200, data: [] }]);
  await installBenchmarkRoute(page, { status: 200, data: [] });
  await openAuthenticatedSettings(page);

  await page.getByTestId('openrouter-api-key-input').fill('sk-or-test-empty-catalog');
  await page.getByTestId('openrouter-save-key-button').click();

  await expect(page.getByTestId('openrouter-key-configured')).toBeVisible();
  await expect(page.getByTestId('openrouter-vision-model').locator('option')).toHaveText([
    'Select a compatible model',
  ]);
  await expect(page.getByTestId('openrouter-transfer-model').locator('option')).toHaveText([
    'Select a compatible model',
  ]);
  await expect(page.getByTestId('openrouter-vision-model')).toBeDisabled();
  await expect(page.getByTestId('openrouter-transfer-model')).toBeDisabled();
  await expect(page.getByTestId('openrouter-transfer-prompt-field')).toBeVisible();
  await expect(page.getByTestId('openrouter-configuration-status')).toContainText('not ready');
});

test('refreshes on every Settings entry, retains IDs on transient failure, and clears invalid IDs after retry', async ({
  page,
}) => {
  const capture = await installCatalogRoute(page, [
    { status: 200, data: [sharedModel] },
    { status: 503 },
    { status: 200, data: [visionOnlyModel, sharedTransferOnlyModel] },
  ]);
  await installBenchmarkRoute(page, { status: 200, data: [] });
  await openAuthenticatedSettings(page);
  await page.getByTestId('openrouter-api-key-input').fill('sk-or-test-refresh-secret');
  await page.getByTestId('openrouter-save-key-button').click();
  await page.getByTestId('openrouter-vision-model').selectOption('provider/shared:free');
  await page.getByTestId('openrouter-transfer-model').selectOption('provider/shared:free');

  await page.getByRole('link', { name: 'Accounts' }).click();
  await page.getByRole('link', { name: 'Settings' }).click();
  await expandSettingsSections(page);
  await expect(page.getByRole('alert')).toContainText('could not provide the model catalog');
  await expect(page.getByTestId('openrouter-vision-model')).toBeDisabled();
  await expect(page.getByTestId('openrouter-transfer-model')).toBeDisabled();

  const storedAfterFailure = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('conspectus.openRouterReceiptSettings') ?? '{}'),
  );
  expect(storedAfterFailure.settingsByAccountId['mock-home-account']).toMatchObject({
    visionModelId: 'provider/shared:free',
    transferModelId: 'provider/shared:free',
  });

  await page.getByTestId('openrouter-retry-catalog-button').click();
  await expect(page.getByTestId('openrouter-vision-model')).toBeEnabled();
  await expect(page.getByTestId('openrouter-transfer-model')).toBeEnabled();
  await expect(page.getByTestId('openrouter-vision-model')).toHaveValue('');
  await expect(page.getByTestId('openrouter-transfer-model')).toHaveValue('provider/shared:free');
  const storedAfterSuccessfulRetry = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('conspectus.openRouterReceiptSettings') ?? '{}'),
  );
  expect(storedAfterSuccessfulRetry.settingsByAccountId['mock-home-account']).toMatchObject({
    visionModelId: null,
    transferModelId: 'provider/shared:free',
  });
  expect(capture.requests).toHaveLength(3);

  await page.getByRole('link', { name: 'Accounts' }).click();
  await page.getByRole('link', { name: 'Settings' }).click();
  await expandSettingsSections(page);
  await expect(
    page.getByText('The API key is valid and the current model catalog is loaded.'),
  ).toBeVisible();
  expect(capture.requests).toHaveLength(4);
});

test('does not expose one Microsoft account configuration to another and supports explicit deletion', async ({
  context,
  page,
}) => {
  await installCatalogRoute(page, [{ status: 200, data: [sharedModel] }]);
  await installBenchmarkRoute(page, { status: 200, data: [] });
  await installMockAuthClient(page, {
    startAuthenticated: true,
    accountHomeAccountId: 'account-one',
    accountUsername: 'one@example.com',
  });
  await page.goto(appPath('#/settings'));
  await expandSettingsSections(page);
  await page.getByTestId('openrouter-api-key-input').fill('sk-or-test-account-one');
  await page.getByTestId('openrouter-save-key-button').click();
  await expect(page.getByTestId('openrouter-key-configured')).toBeVisible();

  const secondPage = await context.newPage();
  const secondCapture = await installCatalogRoute(secondPage, [
    { status: 200, data: [sharedModel] },
  ]);
  await installBenchmarkRoute(secondPage, { status: 200, data: [] });
  await installMockAuthClient(secondPage, {
    startAuthenticated: true,
    accountHomeAccountId: 'account-two',
    accountUsername: 'two@example.com',
  });
  await secondPage.goto(appPath('#/settings'));
  await expandSettingsSections(secondPage);
  await expect(secondPage.getByText('two@example.com')).toBeVisible();
  await expect(secondPage.getByTestId('openrouter-key-configured')).toHaveCount(0);
  await expect(secondPage.getByTestId('openrouter-vision-model')).toBeDisabled();
  expect(secondCapture.requests).toHaveLength(0);
  await secondPage.close();

  await page.getByTestId('openrouter-delete-key-button').click();
  await expect(page.getByTestId('openrouter-key-configured')).toHaveCount(0);
  expect(
    await page.evaluate(() => localStorage.getItem('conspectus.openRouterReceiptSettings')),
  ).toBeNull();
});
