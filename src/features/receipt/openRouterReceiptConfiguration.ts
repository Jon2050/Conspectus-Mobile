// Defines stored and currently validated OpenRouter receipt configuration contracts.
import {
  getSelectableOpenRouterReasoningEfforts,
  resolveOpenRouterReasoning,
  type OpenRouterCompatibleModelCatalog,
  type OpenRouterReasoningCapabilities,
  type OpenRouterReasoningConfiguration,
  type OpenRouterReasoningEffort,
} from '@openrouter';

import {
  DEFAULT_TRANSFER_DERIVATION_RULES,
  RECEIPT_EXTRACTION_SYSTEM_PROMPT,
  TRANSFER_DERIVATION_SYSTEM_PROMPT,
} from './prompts';

export interface StoredModelReasoning {
  readonly modelId: string;
  readonly capabilities: OpenRouterReasoningCapabilities;
  readonly selectedEffort?: OpenRouterReasoningEffort;
}

export interface StoredOpenRouterReceiptSettings {
  readonly visionReasoning?: StoredModelReasoning;
  readonly transferReasoning?: StoredModelReasoning;
  readonly apiKey: string;
  readonly visionModelId: string | null;
  readonly transferModelId: string | null;
  readonly transferRulesOverride: string | null;
  readonly transcriptionModelId?: string | null;
}

export interface ReadyOpenRouterReceiptConfiguration {
  readonly visionReasoning?: OpenRouterReasoningConfiguration | undefined;
  readonly transferReasoning?: OpenRouterReasoningConfiguration | undefined;
  readonly apiKey: string;
  readonly visionModelId: string;
  readonly transferModelId: string;
  readonly extractionPrompt: typeof RECEIPT_EXTRACTION_SYSTEM_PROMPT;
  readonly transferPrompt: typeof TRANSFER_DERIVATION_SYSTEM_PROMPT;
  readonly transferRules: string;
}

/** Dictation shares the key, transfer model and category rules with receipts, but needs no vision model. */
export interface ReadyDictationConfiguration {
  readonly apiKey: string;
  /** Null allows typed input only. */
  readonly transcriptionModelId: string | null;
  readonly transferModelId: string;
  readonly transferReasoning?: OpenRouterReasoningConfiguration | undefined;
  readonly transferRules: string;
}

export const createEmptyOpenRouterReceiptSettings = (
  apiKey: string,
): StoredOpenRouterReceiptSettings => ({
  apiKey,
  visionModelId: null,
  transferModelId: null,
  transferRulesOverride: null,
});

export const resolveTransferDerivationRules = (settings: StoredOpenRouterReceiptSettings): string =>
  settings.transferRulesOverride ?? DEFAULT_TRANSFER_DERIVATION_RULES.text;

const includesModel = (
  models: OpenRouterCompatibleModelCatalog['visionModels'],
  modelId: string | null,
): modelId is string => modelId !== null && models.some((model) => model.id === modelId);

const buildStoredReasoning = (
  model: OpenRouterCompatibleModelCatalog['visionModels'][number],
  previous: StoredModelReasoning | undefined,
): StoredModelReasoning | undefined => {
  if (!model.reasoning) {
    return undefined;
  }

  const selectable = getSelectableOpenRouterReasoningEfforts(model.reasoning);
  const selectedEffort =
    previous?.modelId === model.id &&
    previous.selectedEffort &&
    selectable.includes(previous.selectedEffort)
      ? previous.selectedEffort
      : undefined;

  return {
    modelId: model.id,
    capabilities: model.reasoning,
    ...(selectedEffort ? { selectedEffort } : {}),
  };
};

const isPreservablePaidSelection = (
  modelId: string | null,
  benchmarksUnavailable: boolean | undefined,
): boolean => benchmarksUnavailable === true && modelId !== null && !modelId.endsWith(':free');

export const reconcileOpenRouterModelSelections = (
  settings: StoredOpenRouterReceiptSettings,
  catalog: OpenRouterCompatibleModelCatalog,
): StoredOpenRouterReceiptSettings => {
  const vision = catalog.visionModels.find((model) => model.id === settings.visionModelId);
  const transfer = catalog.transferModels.find((model) => model.id === settings.transferModelId);
  // Always replace both snapshots, including when the new key/catalog has no capabilities.
  const base = { ...settings };
  delete base.visionReasoning;
  delete base.transferReasoning;

  const preserveVision =
    !vision && isPreservablePaidSelection(settings.visionModelId, catalog.benchmarksUnavailable);
  const preserveTransfer =
    !transfer &&
    isPreservablePaidSelection(settings.transferModelId, catalog.benchmarksUnavailable);

  const visionReasoning = vision
    ? buildStoredReasoning(vision, settings.visionReasoning)
    : preserveVision && settings.visionReasoning?.modelId === settings.visionModelId
      ? settings.visionReasoning
      : undefined;
  const transferReasoning = transfer
    ? buildStoredReasoning(transfer, settings.transferReasoning)
    : preserveTransfer && settings.transferReasoning?.modelId === settings.transferModelId
      ? settings.transferReasoning
      : undefined;

  // Without a loaded speech catalog the saved selection is not disproved.
  if (catalog.transcriptionModels?.every((model) => model.id !== settings.transcriptionModelId)) {
    delete base.transcriptionModelId;
  }

  return {
    ...base,
    visionModelId: vision?.id ?? (preserveVision ? settings.visionModelId : null),
    transferModelId: transfer?.id ?? (preserveTransfer ? settings.transferModelId : null),
    ...(visionReasoning ? { visionReasoning } : {}),
    ...(transferReasoning ? { transferReasoning } : {}),
  };
};

const resolveStoredReasoning = (
  stored: StoredModelReasoning | undefined,
  modelId: string,
): OpenRouterReasoningConfiguration | undefined => {
  if (!stored || stored.modelId !== modelId) {
    return undefined;
  }

  const selectable = getSelectableOpenRouterReasoningEfforts(stored.capabilities);
  const effort =
    stored.selectedEffort && selectable.includes(stored.selectedEffort)
      ? stored.selectedEffort
      : selectable[0];

  return resolveOpenRouterReasoning(stored.capabilities, effort ?? 'lowest');
};

export const toStoredReadyOpenRouterReceiptConfiguration = (
  settings: StoredOpenRouterReceiptSettings,
): ReadyOpenRouterReceiptConfiguration | null => {
  const transferRules = resolveTransferDerivationRules(settings);
  if (
    !settings.apiKey.trim() ||
    settings.visionModelId === null ||
    settings.transferModelId === null ||
    !RECEIPT_EXTRACTION_SYSTEM_PROMPT.text.trim() ||
    !TRANSFER_DERIVATION_SYSTEM_PROMPT.text.trim() ||
    !transferRules.trim()
  ) {
    return null;
  }

  return {
    visionReasoning: resolveStoredReasoning(settings.visionReasoning, settings.visionModelId),
    transferReasoning: resolveStoredReasoning(settings.transferReasoning, settings.transferModelId),
    apiKey: settings.apiKey,
    visionModelId: settings.visionModelId,
    transferModelId: settings.transferModelId,
    extractionPrompt: RECEIPT_EXTRACTION_SYSTEM_PROMPT,
    transferPrompt: TRANSFER_DERIVATION_SYSTEM_PROMPT,
    transferRules,
  };
};

export const toStoredReadyDictationConfiguration = (
  settings: StoredOpenRouterReceiptSettings,
): ReadyDictationConfiguration | null =>
  settings.transferModelId === null
    ? null
    : {
        apiKey: settings.apiKey,
        transcriptionModelId: settings.transcriptionModelId ?? null,
        transferModelId: settings.transferModelId,
        transferReasoning: resolveStoredReasoning(
          settings.transferReasoning,
          settings.transferModelId,
        ),
        transferRules: resolveTransferDerivationRules(settings),
      };

export const toReadyOpenRouterReceiptConfiguration = (
  settings: StoredOpenRouterReceiptSettings,
  catalog: OpenRouterCompatibleModelCatalog,
): ReadyOpenRouterReceiptConfiguration | null => {
  if (
    !includesModel(catalog.visionModels, settings.visionModelId) ||
    !includesModel(catalog.transferModels, settings.transferModelId)
  ) {
    return null;
  }

  return toStoredReadyOpenRouterReceiptConfiguration(
    reconcileOpenRouterModelSelections(settings, catalog),
  );
};
