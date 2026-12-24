// Verifies Settings orchestration for validation, reconciliation, retries, isolation, and secrecy.
import { describe, expect, it, vi } from 'vitest';
import {
  OpenRouterCatalogError,
  parseOpenRouterCompatibleModelCatalog,
  type OpenRouterCompatibleModelCatalog,
  type OpenRouterModelCatalogClient,
} from '@openrouter';

import {
  createOpenRouterSettingsStore,
  toStoredReadyOpenRouterReceiptConfiguration,
  type OpenRouterSettingsStore,
  type StoredOpenRouterReceiptSettings,
} from '../../receipt';
import { createSettingsOpenRouterController } from './settingsOpenRouterController';

const compatibleCatalog = (
  visionIds = ['shared-model'],
  transferIds = ['shared-model'],
): OpenRouterCompatibleModelCatalog => ({
  visionModels: visionIds.map((id) => ({ id, name: `Name ${id}`, label: `Name ${id} — ${id}` })),
  transferModels: transferIds.map((id) => ({
    id,
    name: `Name ${id}`,
    label: `Name ${id} — ${id}`,
  })),
});

const storedSettings = (
  overrides: Partial<StoredOpenRouterReceiptSettings> = {},
): StoredOpenRouterReceiptSettings => ({
  apiKey: 'saved-secret-key',
  visionModelId: 'shared-model',
  transferModelId: 'shared-model',
  transferRulesOverride: '- Custom group with category [Custom].',
  ...overrides,
});

const createStore = (): OpenRouterSettingsStore => {
  const values = new Map<string, string>();
  return createOpenRouterSettingsStore({
    storage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value);
      },
      removeItem: (key) => {
        values.delete(key);
      },
    },
  });
};

const createClient = (
  load: OpenRouterModelCatalogClient['load'],
): OpenRouterModelCatalogClient => ({
  load,
});

describe('createSettingsOpenRouterController', () => {
  it('retains custom rules through activation, catalog refresh, key/model changes and restart', async () => {
    const settingsStore = createStore();
    const rules = '  Eigene Regeln\nObst immer [Wochenmarkt], auch bei neuen App-Regeln.\n';
    settingsStore.write('one', storedSettings({ transferRulesOverride: rules }));
    const options = {
      settingsStore,
      catalogClient: createClient(async () =>
        compatibleCatalog(['shared-model', 'other'], ['shared-model', 'other']),
      ),
    };
    const controller = createSettingsOpenRouterController(options);
    await controller.activateAccount('one');
    await controller.retryCatalog();
    await controller.validateAndSaveApiKey('replacement-key');
    controller.selectVisionModel('other');
    controller.selectTransferModel('other');
    expect(controller.getReadyConfiguration()?.transferRules).toBe(rules);
    controller.dispose();

    const restarted = createSettingsOpenRouterController(options);
    await restarted.activateAccount('one');
    expect(restarted.getReadyConfiguration()?.transferRules).toBe(rules);
    expect(settingsStore.read('one')?.transferRulesOverride).toBe(rules);
    restarted.dispose();
  });

  it('stores and clears the speech model independently of the receipt models', async () => {
    const store = createStore();
    store.write('one', storedSettings());
    const speechModel = { id: 'speech', name: 'Speech', pricePerHour: 0.1, typicalSeconds: 0.6 };
    const controller = createSettingsOpenRouterController({
      settingsStore: store,
      catalogClient: createClient(async () => ({
        ...compatibleCatalog(),
        transcriptionModels: [speechModel],
      })),
    });
    await controller.activateAccount('one');
    expect(controller.getState().transcriptionModels).toEqual([speechModel]);

    controller.selectTranscriptionModel('speech');
    expect(controller.getState().selectedTranscriptionModelId).toBe('speech');
    expect(store.read('one')?.transcriptionModelId).toBe('speech');

    controller.selectTranscriptionModel('');
    expect(controller.getState()).toMatchObject({
      selectedTranscriptionModelId: null,
      selectedTransferModelId: 'shared-model',
    });
    controller.dispose();
  });

  it('stores a benchmark-filtered paid model and lets the user pick among the lowest 3 reasoning levels', async () => {
    const store = createStore();
    const load = vi.fn().mockResolvedValue(
      parseOpenRouterCompatibleModelCatalog(
        {
          data: [
            {
              id: 'text:free',
              name: 'Text',
              pricing: { prompt: '0', completion: '0' },
              architecture: { input_modalities: ['text'], output_modalities: ['text'] },
            },
            {
              id: 'deepseek/deepseek-v4.1-flash-1214',
              canonical_slug: 'deepseek/deepseek-v4.1-flash-20261214',
              name: 'DeepSeek V4.1 Flash 1214',
              pricing: { prompt: '0.000000034', completion: '0.0000006' },
              architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
              reasoning: { mandatory: false, supported_efforts: ['max', 'high', 'low', 'none'] },
            },
          ],
        },
        {
          data: [
            {
              source: 'artificial-analysis',
              model_permaslug: 'deepseek/deepseek-v4.1-flash-20261214',
              intelligence_index: 38,
            },
          ],
        },
      ),
    );
    const controller = createSettingsOpenRouterController({
      settingsStore: store,
      catalogClient: { load },
    });
    await controller.activateAccount('one');
    await controller.validateAndSaveApiKey('key');
    controller.selectVisionModel('deepseek/deepseek-v4.1-flash-1214');
    controller.selectTransferModel('deepseek/deepseek-v4.1-flash-1214');
    expect(controller.getState().visionReasoningOptions).toEqual(['none', 'low', 'high']);
    expect(controller.getState().selectedVisionReasoningEffort).toBe('none');
    expect(controller.getReadyConfiguration()?.visionReasoning).toEqual({ enabled: false });
    controller.selectVisionReasoningEffort('low');
    controller.selectTransferReasoningEffort('high');
    expect(controller.getReadyConfiguration()?.visionReasoning).toEqual({
      enabled: true,
      effort: 'low',
    });
    expect(controller.getReadyConfiguration()?.transferReasoning).toEqual({
      enabled: true,
      effort: 'high',
    });
    const saved = store.read('one')!;
    expect(toStoredReadyOpenRouterReceiptConfiguration(saved)?.visionReasoning).toEqual({
      enabled: true,
      effort: 'low',
    });
    expect(toStoredReadyOpenRouterReceiptConfiguration(saved)?.transferReasoning).toEqual({
      enabled: true,
      effort: 'high',
    });
    expect(load).toHaveBeenCalledTimes(1);
    await controller.activateAccount(null);
    await controller.activateAccount('one');
    expect(controller.getState().selectedVisionModelId).toBe('deepseek/deepseek-v4.1-flash-1214');
    expect(controller.getState().selectedVisionReasoningEffort).toBe('low');
    expect(controller.getState().selectedTransferReasoningEffort).toBe('high');
    controller.dispose();
  });

  it('drops old capability snapshots when replacing the key during a benchmark outage', async () => {
    const store = createStore();
    const freeOnly: OpenRouterCompatibleModelCatalog = {
      visionModels: [],
      transferModels: [],
      benchmarksUnavailable: true,
    };
    store.write(
      'one',
      storedSettings({
        visionModelId: 'mistralai/mistral-5-flash',
        transferModelId: 'mistralai/mistral-5-flash',
        visionReasoning: {
          modelId: 'mistralai/mistral-5-flash',
          capabilities: { mandatory: true, supportedEfforts: ['low', 'high', 'max'] },
          selectedEffort: 'high',
        },
        transferReasoning: {
          modelId: 'mistralai/mistral-5-flash',
          capabilities: { mandatory: true, supportedEfforts: ['low', 'high', 'max'] },
          selectedEffort: 'low',
        },
      }),
    );
    const controller = createSettingsOpenRouterController({
      settingsStore: store,
      catalogClient: createClient(async () => freeOnly),
    });
    await controller.activateAccount('one');
    await controller.validateAndSaveApiKey('new-key');

    expect(store.read('one')).toEqual({
      apiKey: 'new-key',
      visionModelId: 'mistralai/mistral-5-flash',
      transferModelId: 'mistralai/mistral-5-flash',
      transferRulesOverride: '- Custom group with category [Custom].',
    });
    expect(controller.getState().configurationIsReady).toBe(false);
    controller.dispose();
  });

  it('replaces capabilities on key, model and account changes and persists refreshed metadata', async () => {
    const store = createStore();
    store.write('one', storedSettings());
    store.write(
      'two',
      storedSettings({
        apiKey: 'account-two',
        visionModelId: 'new-model',
        transferModelId: 'new-model',
      }),
    );
    const richCatalog: OpenRouterCompatibleModelCatalog = {
      visionModels: [
        {
          id: 'shared-model',
          name: 'Shared',
          label: 'Shared',
          reasoning: { mandatory: false, supportedEfforts: ['high', 'minimal', 'none'] },
        },
        {
          id: 'new-model',
          name: 'New',
          label: 'New',
          reasoning: { mandatory: false, supportedEfforts: ['medium', 'low'] },
        },
      ],
      transferModels: [
        { id: 'shared-model', name: 'Shared', label: 'Shared', reasoning: { mandatory: true } },
        { id: 'new-model', name: 'New', label: 'New' },
      ],
    };
    const load = vi.fn().mockResolvedValue(richCatalog);
    const controller = createSettingsOpenRouterController({
      settingsStore: store,
      catalogClient: { load },
    });
    await controller.activateAccount('one');
    expect(toStoredReadyOpenRouterReceiptConfiguration(store.read('one')!)).toMatchObject({
      visionReasoning: { enabled: false },
      transferReasoning: { enabled: true },
    });
    controller.selectVisionModel('new-model');
    expect(
      toStoredReadyOpenRouterReceiptConfiguration(store.read('one')!)?.visionReasoning,
    ).toEqual({ enabled: true, effort: 'low' });
    controller.selectVisionModel('');
    expect(store.read('one')?.visionReasoning).toBeUndefined();
    controller.selectVisionModel('shared-model');
    load.mockResolvedValueOnce(compatibleCatalog());
    await controller.validateAndSaveApiKey('replacement-key-without-metadata');
    expect(store.read('one')).toMatchObject({
      apiKey: 'replacement-key-without-metadata',
      visionModelId: 'shared-model',
    });
    expect(store.read('one')?.visionReasoning).toBeUndefined();
    expect(store.read('one')?.transferReasoning).toBeUndefined();
    await controller.activateAccount('two');
    expect(controller.getReadyConfiguration()?.visionReasoning).toEqual({
      enabled: true,
      effort: 'low',
    });
    expect(controller.getReadyConfiguration()?.transferReasoning).toBeUndefined();
    expect(store.read('one')?.visionReasoning).toBeUndefined();
  });

  it('keeps controls empty until a new key validates, then never exposes that key in state', async () => {
    const settingsStore = createStore();
    const load = vi.fn(async () => compatibleCatalog());
    const controller = createSettingsOpenRouterController({
      settingsStore,
      catalogClient: createClient(load),
    });
    await controller.activateAccount('account-one');

    expect(controller.getState()).toMatchObject({
      catalogStatus: 'idle',
      hasStoredApiKey: false,
      visionModels: [],
      transferModels: [],
    });

    await expect(controller.validateAndSaveApiKey('new-secret-key')).resolves.toBe(true);
    expect(load).toHaveBeenCalledWith('new-secret-key', expect.any(AbortSignal));
    expect(controller.getState()).toMatchObject({
      catalogStatus: 'ready',
      hasStoredApiKey: true,
      selectedVisionModelId: null,
      selectedTransferModelId: null,
      configurationIsReady: false,
    });
    expect(JSON.stringify(controller.getState())).not.toContain('new-secret-key');
    expect(settingsStore.read('account-one')).toMatchObject({ apiKey: 'new-secret-key' });
  });

  it('supports the same model in both roles plus custom and reset rule readiness', async () => {
    const settingsStore = createStore();
    const controller = createSettingsOpenRouterController({
      settingsStore,
      catalogClient: createClient(async () => compatibleCatalog()),
    });
    await controller.activateAccount('account-one');
    await controller.validateAndSaveApiKey('new-secret-key');

    controller.selectVisionModel('shared-model');
    controller.selectTransferModel('shared-model');
    expect(controller.getState().configurationIsReady).toBe(true);
    expect(controller.getReadyConfiguration()).toMatchObject({
      visionModelId: 'shared-model',
      transferModelId: 'shared-model',
    });

    controller.setTransferRules('  ');
    expect(controller.getState().configurationIsReady).toBe(false);
    controller.setTransferRules('- My custom group uses [Custom].');
    expect(controller.getState().configurationIsReady).toBe(true);
    expect(settingsStore.read('account-one')?.transferRulesOverride).toBe(
      '- My custom group uses [Custom].',
    );

    controller.resetTransferRules();
    expect(controller.getState()).toMatchObject({
      transferRulesUseDefault: true,
      configurationIsReady: true,
    });
    expect(settingsStore.read('account-one')?.transferRulesOverride).toBeNull();
  });

  it('starts a fresh saved-key catalog request for each new Settings controller', async () => {
    const settingsStore = createStore();
    settingsStore.write('account-one', storedSettings());
    const load = vi.fn(async () => compatibleCatalog());

    const firstController = createSettingsOpenRouterController({
      settingsStore,
      catalogClient: createClient(load),
    });
    await firstController.activateAccount('account-one');
    firstController.dispose();

    const secondController = createSettingsOpenRouterController({
      settingsStore,
      catalogClient: createClient(load),
    });
    await secondController.activateAccount('account-one');

    expect(load).toHaveBeenCalledTimes(2);
  });

  it('clears newly ineligible selections only after a successful authoritative refresh', async () => {
    const settingsStore = createStore();
    settingsStore.write('account-one', storedSettings());
    const controller = createSettingsOpenRouterController({
      settingsStore,
      catalogClient: createClient(async () => compatibleCatalog(['new-vision'], ['shared-model'])),
    });

    await controller.activateAccount('account-one');

    expect(controller.getState()).toMatchObject({
      catalogStatus: 'ready',
      selectedVisionModelId: null,
      selectedTransferModelId: 'shared-model',
    });
    expect(settingsStore.read('account-one')).toMatchObject({
      visionModelId: null,
      transferModelId: 'shared-model',
    });
  });

  it.each([
    ['invalid_key', 'invalid_key'],
    ['network_error', 'network_error'],
    ['provider_error', 'provider_error'],
    ['invalid_response', 'invalid_response'],
  ] as const)(
    'keeps stored IDs internally and disables visible choices after a %s failure',
    async (errorCode, expectedStatus) => {
      const settingsStore = createStore();
      settingsStore.write('account-one', storedSettings());
      const controller = createSettingsOpenRouterController({
        settingsStore,
        catalogClient: createClient(async () => {
          throw new OpenRouterCatalogError(errorCode);
        }),
      });

      await controller.activateAccount('account-one');

      expect(controller.getState()).toMatchObject({
        catalogStatus: expectedStatus,
        visionModels: [],
        transferModels: [],
        selectedVisionModelId: null,
        selectedTransferModelId: null,
      });
      expect(settingsStore.read('account-one')).toEqual(storedSettings());
    },
  );

  it('retries a transient replacement without overwriting the prior saved key first', async () => {
    const settingsStore = createStore();
    settingsStore.write('account-one', storedSettings());
    const load = vi
      .fn<OpenRouterModelCatalogClient['load']>()
      .mockResolvedValueOnce(compatibleCatalog())
      .mockRejectedValueOnce(new OpenRouterCatalogError('network_error'))
      .mockResolvedValueOnce(compatibleCatalog());
    const controller = createSettingsOpenRouterController({
      settingsStore,
      catalogClient: createClient(load),
    });
    await controller.activateAccount('account-one');

    await controller.validateAndSaveApiKey('replacement-secret-key');
    expect(settingsStore.read('account-one')?.apiKey).toBe('saved-secret-key');

    await controller.retryCatalog();
    expect(settingsStore.read('account-one')?.apiKey).toBe('replacement-secret-key');
  });

  it('isolates account state and ignores an older request after an account switch', async () => {
    const settingsStore = createStore();
    settingsStore.write('account-one', storedSettings({ apiKey: 'secret-one' }));
    settingsStore.write('account-two', storedSettings({ apiKey: 'secret-two' }));
    let resolveFirst: (catalog: OpenRouterCompatibleModelCatalog) => void = () => {};
    const firstCatalog = new Promise<OpenRouterCompatibleModelCatalog>((resolve) => {
      resolveFirst = resolve;
    });
    const load = vi.fn(async (apiKey: string) =>
      apiKey === 'secret-one' ? firstCatalog : compatibleCatalog(),
    );
    const controller = createSettingsOpenRouterController({
      settingsStore,
      catalogClient: createClient(load),
    });

    const firstActivation = controller.activateAccount('account-one');
    await controller.activateAccount('account-two');
    resolveFirst(compatibleCatalog(['wrong-model'], ['wrong-model']));
    await firstActivation;

    expect(controller.getReadyConfiguration()?.apiKey).toBe('secret-two');
    expect(controller.getState().selectedVisionModelId).toBe('shared-model');
  });

  it('deletes only the active configuration and clears in-memory state after local reset', async () => {
    const settingsStore = createStore();
    settingsStore.write('account-one', storedSettings({ apiKey: 'secret-one' }));
    settingsStore.write('account-two', storedSettings({ apiKey: 'secret-two' }));
    const controller = createSettingsOpenRouterController({
      settingsStore,
      catalogClient: createClient(async () => compatibleCatalog()),
    });
    await controller.activateAccount('account-one');

    controller.deleteConfiguration();
    expect(settingsStore.read('account-one')).toBeNull();
    expect(settingsStore.read('account-two')).toMatchObject({ apiKey: 'secret-two' });
    expect(controller.getState()).toMatchObject({ catalogStatus: 'idle', hasStoredApiKey: false });

    await controller.validateAndSaveApiKey('new-secret-one');
    controller.clearAfterLocalReset();
    expect(controller.getState()).toMatchObject({ catalogStatus: 'idle', hasStoredApiKey: false });
    expect(JSON.stringify(controller.getState())).not.toContain('new-secret-one');
  });
});
