// Turns one short German WAV recording into text through OpenRouter's transcription endpoint.
import { OpenRouterRequestError, postOpenRouterJson } from './openRouterRequest';

export const OPENROUTER_TRANSCRIPTIONS_URL = 'https://openrouter.ai/api/v1/audio/transcriptions';
const TIMEOUT_MS = 20_000;
const MAX_RESPONSE_CHARACTERS = 64 * 1024;

export interface OpenRouterTranscriptionRequest {
  readonly apiKey: string;
  readonly model: string;
  readonly wavBase64: string;
}

export interface OpenRouterTranscriptionClient {
  /** Resolves with an empty string when the model heard no words. */
  transcribe(request: OpenRouterTranscriptionRequest, signal?: AbortSignal): Promise<string>;
}

export const createOpenRouterTranscriptionClient = (
  options: { readonly fetch?: typeof fetch; readonly timeoutMs?: number } = {},
): OpenRouterTranscriptionClient => ({
  async transcribe({ apiKey, model, wavBase64 }, signal): Promise<string> {
    const { payload, status } = await postOpenRouterJson(
      {
        url: OPENROUTER_TRANSCRIPTIONS_URL,
        apiKey,
        body: { model, language: 'de', input_audio: { data: wavBase64, format: 'wav' } },
        fetch: options.fetch ?? globalThis.fetch.bind(globalThis),
        timeoutMs: options.timeoutMs ?? TIMEOUT_MS,
        maxResponseCharacters: MAX_RESPONSE_CHARACTERS,
      },
      signal,
    );
    const text = payload['text'];
    if (typeof text !== 'string') {
      throw new OpenRouterRequestError('invalid_response', status);
    }
    // Some models add speaker markers such as <|speaker:0|> to the spoken words.
    return text
      .replace(/<\|[^|]*\|>/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim();
  },
});

export const openRouterTranscriptionClient = createOpenRouterTranscriptionClient();
