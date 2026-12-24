// Sends one bounded, non-streaming OpenRouter request through a redacted provider boundary.
export type OpenRouterRequestErrorCode =
  | 'model_unavailable'
  | 'auth_error'
  | 'rate_limited'
  | 'network_error'
  | 'timeout'
  | 'refusal'
  | 'provider_error'
  | 'invalid_response'
  | 'over_limit';

export class OpenRouterRequestError extends Error {
  readonly code: OpenRouterRequestErrorCode;
  readonly status: number | null;

  constructor(code: OpenRouterRequestErrorCode, status: number | null = null) {
    super(`OpenRouter request failed (${code}).`);
    this.name = 'OpenRouterRequestError';
    this.code = code;
    this.status = status;
  }
}

export interface UnknownRecord {
  readonly [key: string]: unknown;
}

const OVER_LIMIT_ERROR_TYPES = new Set([
  'context_length_exceeded',
  'max_tokens_exceeded',
  'token_limit_exceeded',
  'string_too_long',
  'payload_too_large',
  'image_too_large',
]);

export const isRecord = (value: unknown): value is UnknownRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const readProviderErrorType = (value: unknown): string | null => {
  if (!isRecord(value)) {
    return null;
  }

  const metadata = value['metadata'];
  if (!isRecord(metadata)) {
    return null;
  }

  const errorType = metadata['error_type'];
  return typeof errorType === 'string' ? errorType : null;
};

export const readProviderErrorStatus = (value: unknown, fallback: number): number => {
  if (!isRecord(value)) {
    return fallback;
  }

  const code = value['code'];
  return typeof code === 'number' && Number.isInteger(code) ? code : fallback;
};

export const classifyProviderFailure = (
  status: number,
  providerError: unknown,
): OpenRouterRequestError => {
  const errorType = readProviderErrorType(providerError);

  if (
    errorType === 'refusal' ||
    errorType === 'content_policy_violation' ||
    errorType === 'invalid_image' ||
    errorType === 'image_too_small' ||
    errorType === 'unsupported_image_format'
  ) {
    return new OpenRouterRequestError('refusal', status);
  }
  if (status === 413 || (errorType !== null && OVER_LIMIT_ERROR_TYPES.has(errorType))) {
    return new OpenRouterRequestError('over_limit', status);
  }
  if (
    status === 401 ||
    status === 402 ||
    status === 403 ||
    errorType === 'authentication' ||
    errorType === 'payment_required' ||
    errorType === 'permission_denied'
  ) {
    return new OpenRouterRequestError('auth_error', status);
  }
  if (status === 429 || errorType === 'rate_limit_exceeded') {
    return new OpenRouterRequestError('rate_limited', status);
  }
  if (status === 408 || status === 504 || errorType === 'timeout') {
    return new OpenRouterRequestError('timeout', status);
  }
  if (status === 404 || errorType === 'model_not_found' || errorType === 'no_available_endpoints') {
    return new OpenRouterRequestError('model_unavailable', status);
  }
  return new OpenRouterRequestError('provider_error', status);
};

const createAbortError = (): DOMException =>
  new DOMException('OpenRouter request was cancelled.', 'AbortError');

const throwIfAborted = (signal: AbortSignal | undefined): void => {
  if (signal?.aborted === true) {
    throw createAbortError();
  }
};

export interface OpenRouterJsonRequest {
  readonly url: string;
  readonly apiKey: string;
  readonly body: UnknownRecord;
  readonly fetch: typeof fetch;
  readonly timeoutMs: number;
  readonly maxResponseCharacters: number;
}

export interface OpenRouterJsonResponse {
  readonly payload: UnknownRecord;
  readonly status: number;
}

/** Resolves only for a successful JSON object without a provider error. */
export const postOpenRouterJson = async (
  request: OpenRouterJsonRequest,
  signal?: AbortSignal,
): Promise<OpenRouterJsonResponse> => {
  throwIfAborted(signal);
  const normalizedApiKey = request.apiKey.trim();
  if (!normalizedApiKey) {
    throw new OpenRouterRequestError('auth_error');
  }

  const requestAbortController = new AbortController();
  let didTimeout = false;
  const abortFromCaller = (): void => requestAbortController.abort();
  signal?.addEventListener('abort', abortFromCaller, { once: true });
  if (signal?.aborted === true) {
    requestAbortController.abort();
  }
  const timeoutId = setTimeout(() => {
    didTimeout = true;
    requestAbortController.abort();
  }, request.timeoutMs);

  try {
    let response: Response;
    try {
      response = await request.fetch(request.url, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${normalizedApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(request.body),
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        signal: requestAbortController.signal,
      });
    } catch {
      if (signal?.aborted === true) {
        throw createAbortError();
      }
      throw new OpenRouterRequestError(didTimeout ? 'timeout' : 'network_error');
    }

    let responseText: string;
    try {
      responseText = await response.text();
    } catch {
      if (signal?.aborted === true) {
        throw createAbortError();
      }
      if (didTimeout) {
        throw new OpenRouterRequestError('timeout');
      }
      if (!response.ok) {
        throw classifyProviderFailure(response.status, null);
      }
      throw new OpenRouterRequestError('invalid_response', response.status);
    }
    if (responseText.length > request.maxResponseCharacters) {
      throw new OpenRouterRequestError('over_limit', response.status);
    }

    let payload: unknown;
    try {
      payload = JSON.parse(responseText);
    } catch {
      if (!response.ok) {
        throw classifyProviderFailure(response.status, null);
      }
      throw new OpenRouterRequestError('invalid_response', response.status);
    }

    if (!response.ok) {
      const providerError = isRecord(payload) ? payload['error'] : null;
      throw classifyProviderFailure(response.status, providerError);
    }

    if (!isRecord(payload)) {
      throw new OpenRouterRequestError('invalid_response', response.status);
    }
    const providerError = payload['error'];
    if (providerError !== undefined && providerError !== null) {
      const status = readProviderErrorStatus(providerError, response.status);
      throw classifyProviderFailure(status, providerError);
    }
    return { payload, status: response.status };
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener('abort', abortFromCaller);
  }
};
