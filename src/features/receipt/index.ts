// Exposes receipt AI settings, capture, analysis, and transfer-preparation feature contracts.
export { DEFAULT_TRANSFER_DERIVATION_RULES } from './prompts';
export { validateReceiptSetup } from './receiptSetupValidation';
export type { VersionedReceiptPrompt } from './prompts';
export { createReceiptAnalysisController } from './receiptAnalysisController';
export type {
  ReceiptAnalysisController,
  ReceiptAnalysisErrorCode,
  ReceiptAnalysisPhase,
  ReceiptAnalysisStage,
  ReceiptAnalysisState,
} from './receiptAnalysisController';
export {
  listReceiptSourceAccountOptions,
  validatePreparedReceiptTransferCommands,
} from './receiptTransferCommandBuilder';
export type {
  ReceiptTransferCommandBuildResult,
  ReceiptTransferPreparationError,
  ReceiptTransferPreparationErrorCode,
} from './receiptTransferCommandBuilder';
export { createReceiptTransferPreparationController } from './receiptTransferPreparationController';
export type {
  ReceiptProcessingStep,
  ReceiptProcessingStepId,
  ReceiptProcessingStepStatus,
  ReceiptTransferPreparationController,
  ReceiptTransferPreparationPhase,
  ReceiptTransferPreparationState,
} from './receiptTransferPreparationController';
export {
  createEmptyOpenRouterReceiptSettings,
  reconcileOpenRouterModelSelections,
  resolveTransferDerivationRules,
  toReadyOpenRouterReceiptConfiguration,
  toStoredReadyDictationConfiguration,
  toStoredReadyOpenRouterReceiptConfiguration,
} from './openRouterReceiptConfiguration';
export type {
  ReadyDictationConfiguration,
  ReadyOpenRouterReceiptConfiguration,
  StoredOpenRouterReceiptSettings,
} from './openRouterReceiptConfiguration';
export {
  createOpenRouterSettingsStore,
  normalizeOpenRouterSettings,
  openRouterSettingsStore,
} from './openRouterSettingsStore';
export type {
  OpenRouterSettingsStorageAdapter,
  OpenRouterSettingsStore,
} from './openRouterSettingsStore';
export { browserReceiptImageCodec } from './browserReceiptImageCodec';
export {
  readReceiptFromClipboard,
  receiptClipboardIsAvailable,
  ReceiptClipboardError,
} from './receiptClipboard';
export type { ReceiptClipboardErrorCode } from './receiptClipboard';
export { findReceiptFile, RECEIPT_FILE_ACCEPT } from './receiptFile';
export { discardSharedReceipt, takeSharedReceipt } from './sharedReceiptHandoff';
export { createReceiptImageNormalizer } from './receiptImageNormalization';
export { createReceiptCaptureController } from './receiptCaptureController';
export type {
  ReceiptCaptureController,
  ReceiptCaptureErrorCode,
  ReceiptCapturePhase,
  ReceiptCaptureState,
  ReceiptStageOneStarter,
  ReceiptStageOneStartInput,
} from './receiptCaptureController';
