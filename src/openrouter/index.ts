// Defines the public OpenRouter provider boundary used by receipt feature orchestration.
export {
  OPENROUTER_CHAT_COMPLETIONS_URL,
  OPENROUTER_CHAT_COMPLETION_MAX_RESPONSE_CHARACTERS,
  OPENROUTER_CHAT_COMPLETION_TIMEOUT_MS,
  createOpenRouterChatCompletionClient,
  openRouterChatCompletionClient,
} from './chatCompletionClient';
export type {
  OpenRouterChatCompletionClient,
  OpenRouterChatCompletionRequest,
  OpenRouterChatContent,
  OpenRouterChatJpegContent,
  OpenRouterChatMessage,
  OpenRouterChatMessageRole,
  OpenRouterChatTextContent,
} from './chatCompletionClient';
export { OpenRouterRequestError } from './openRouterRequest';
export type { OpenRouterRequestErrorCode } from './openRouterRequest';
export {
  createOpenRouterTranscriptionClient,
  openRouterTranscriptionClient,
} from './transcriptionClient';
export type { OpenRouterTranscriptionClient } from './transcriptionClient';
export type { OpenRouterTranscriptionModelOption } from './transcriptionModels';
export {
  OPENROUTER_INTELLIGENCE_BENCHMARKS_URL,
  OPENROUTER_USER_MODELS_URL,
  OpenRouterCatalogError,
  createOpenRouterModelCatalogClient,
  openRouterModelCatalogClient,
} from './modelCatalogClient';
export type {
  OpenRouterCatalogErrorCode,
  OpenRouterModelCatalogClient,
} from './modelCatalogClient';
export {
  OpenRouterCatalogResponseError,
  parseOpenRouterCompatibleModelCatalog,
} from './modelCatalog';
export type { OpenRouterCompatibleModelCatalog, OpenRouterModelOption } from './modelCatalog';
export { getSelectableOpenRouterReasoningEfforts, resolveOpenRouterReasoning } from './reasoning';
export type {
  OpenRouterReasoningConfiguration,
  OpenRouterReasoningCapabilities,
  OpenRouterReasoningEffort,
} from './reasoning';
