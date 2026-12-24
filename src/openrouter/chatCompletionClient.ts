// Sends bounded, non-streaming OpenRouter chat completions through a redacted provider boundary.
import {
  classifyProviderFailure,
  isRecord,
  OpenRouterRequestError,
  postOpenRouterJson,
  readProviderErrorStatus,
  type UnknownRecord,
} from './openRouterRequest';
import type { OpenRouterReasoningConfiguration } from './reasoning';

export const OPENROUTER_CHAT_COMPLETIONS_URL = 'https://openrouter.ai/api/v1/chat/completions';
export const OPENROUTER_CHAT_COMPLETION_TIMEOUT_MS = 90_000;
export const OPENROUTER_CHAT_COMPLETION_MAX_RESPONSE_CHARACTERS = 128 * 1024;

export type OpenRouterChatMessageRole = 'system' | 'user' | 'assistant';

export interface OpenRouterChatTextContent {
  readonly type: 'text';
  readonly text: string;
}

export interface OpenRouterChatJpegContent {
  readonly type: 'image/jpeg';
  readonly base64: string;
}

export type OpenRouterChatContent = OpenRouterChatTextContent | OpenRouterChatJpegContent;

export interface OpenRouterChatMessage {
  readonly role: OpenRouterChatMessageRole;
  readonly content: string | readonly OpenRouterChatContent[];
}

export interface OpenRouterChatCompletionRequest {
  readonly reasoning?: OpenRouterReasoningConfiguration | undefined;
  readonly apiKey: string;
  readonly model: string;
  readonly messages: readonly OpenRouterChatMessage[];
  /** Lets OpenRouter pick the fastest provider of the model instead of pinning the cheapest one. */
  readonly prefersLowLatency?: boolean;
}

export interface OpenRouterChatCompletionClient {
  complete(request: OpenRouterChatCompletionRequest, signal?: AbortSignal): Promise<string>;
}

interface CreateOpenRouterChatCompletionClientOptions {
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

const serializeMessages = (messages: readonly OpenRouterChatMessage[]): readonly UnknownRecord[] =>
  messages.map((message) => ({
    role: message.role,
    content:
      typeof message.content === 'string'
        ? message.content
        : message.content.map((part) =>
            part.type === 'text'
              ? { type: 'text', text: part.text }
              : {
                  type: 'image_url',
                  image_url: { url: `data:image/jpeg;base64,${part.base64}` },
                },
          ),
  }));

const createRequestBody = (request: OpenRouterChatCompletionRequest): UnknownRecord => {
  return {
    model: request.model,
    messages: serializeMessages(request.messages),
    stream: false,
    ...(request.reasoning ? { reasoning: request.reasoning } : {}),
    provider: request.prefersLowLatency ? { sort: 'latency' } : { allow_fallbacks: false },
  };
};

const parseResponsePayload = (payload: UnknownRecord, httpStatus: number): string => {
  const choices = payload['choices'];
  if (!Array.isArray(choices) || choices.length !== 1) {
    throw new OpenRouterRequestError('invalid_response', httpStatus);
  }

  const choice = choices[0];
  if (!isRecord(choice)) {
    throw new OpenRouterRequestError('invalid_response', httpStatus);
  }

  const choiceError = choice['error'];
  if (choiceError !== undefined && choiceError !== null) {
    const status = readProviderErrorStatus(choiceError, httpStatus);
    throw classifyProviderFailure(status, choiceError);
  }

  const finishReason = choice['finish_reason'];
  if (finishReason !== 'stop') {
    if (finishReason === 'length') {
      throw new OpenRouterRequestError('over_limit', httpStatus);
    }
    if (finishReason === 'content_filter') {
      throw new OpenRouterRequestError('refusal', httpStatus);
    }
    throw new OpenRouterRequestError('invalid_response', httpStatus);
  }

  const message = choice['message'];
  if (!isRecord(message)) {
    throw new OpenRouterRequestError('invalid_response', httpStatus);
  }
  if (message['refusal'] !== undefined && message['refusal'] !== null) {
    throw new OpenRouterRequestError('refusal', httpStatus);
  }

  const content = message['content'];
  if (typeof content !== 'string' || content.trim() === '') {
    throw new OpenRouterRequestError('invalid_response', httpStatus);
  }
  return content;
};

export const createOpenRouterChatCompletionClient = (
  options: CreateOpenRouterChatCompletionClientOptions = {},
): OpenRouterChatCompletionClient => {
  const fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
  const timeoutMs = options.timeoutMs ?? OPENROUTER_CHAT_COMPLETION_TIMEOUT_MS;

  return {
    async complete(request, signal): Promise<string> {
      const { payload, status } = await postOpenRouterJson(
        {
          url: OPENROUTER_CHAT_COMPLETIONS_URL,
          apiKey: request.apiKey,
          body: createRequestBody(request),
          fetch: fetchImpl,
          timeoutMs,
          maxResponseCharacters: OPENROUTER_CHAT_COMPLETION_MAX_RESPONSE_CHARACTERS,
        },
        signal,
      );
      return parseResponsePayload(payload, status);
    },
  };
};

export const openRouterChatCompletionClient = createOpenRouterChatCompletionClient();
