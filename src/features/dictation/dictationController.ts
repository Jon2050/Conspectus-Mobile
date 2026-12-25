// Runs one dictation: record, transcribe and fill the form. Nothing is persisted or booked here.
import {
  createOpenRouterChatCompletionClient,
  openRouterTranscriptionClient,
  OpenRouterRequestError,
  type OpenRouterChatCompletionClient,
  type OpenRouterRequestErrorCode,
  type OpenRouterTranscriptionClient,
} from '@openrouter';

import type { ReadyDictationConfiguration } from '../receipt';
import type { AddTransferFormFields } from '../transfers/addTransferFormState';
import type { AddTransferOptionsState } from '../transfers/transferOptions';
import { createDictationMessages } from './dictationPrompt';
import {
  DictationRecorderError,
  startDictationRecording,
  type DictationRecorderErrorCode,
  type DictationRecording,
  type StartDictationRecording,
} from './dictationRecorder';
import { listOwnAccounts, readDictationResult } from './dictationResult';

const COMPLETION_TIMEOUT_MS = 30_000;
export const MAX_DICTATION_TEXT_LENGTH = 1_000;

export type DictationPhase = 'idle' | 'starting' | 'recording' | 'transcribing' | 'filling';

export type DictationErrorCode =
  | DictationRecorderErrorCode
  | OpenRouterRequestErrorCode
  | 'insufficient_credits'
  | 'transcription_model_unavailable'
  | 'configuration_missing'
  | 'accounts_unavailable'
  | 'not_understood';

export interface DictationState {
  readonly phase: DictationPhase;
  readonly errorCode: DictationErrorCode | null;
  /** Typed or recognized text; it survives errors, so nothing has to be repeated. */
  readonly text: string;
}

export interface DictationController {
  getState(): DictationState;
  subscribe(listener: (state: DictationState) => void): () => void;
  setText(text: string): void;
  startRecording(): Promise<void>;
  readLevel(): number;
  /** Ends the recording, transcribes it and continues with `fill`. */
  finishRecording(): Promise<void>;
  /** Derives the form fields from the current text. */
  fill(): Promise<void>;
  cancel(): void;
}

interface CreateDictationControllerOptions {
  readonly resolveConfiguration: () => ReadyDictationConfiguration | null;
  readonly resolveOptions: () => AddTransferOptionsState;
  readonly onFilled: (fields: AddTransferFormFields, text: string) => void;
  readonly startRecording?: StartDictationRecording;
  readonly transcriptionClient?: OpenRouterTranscriptionClient;
  readonly completionClient?: OpenRouterChatCompletionClient;
  readonly getToday?: () => Date;
}

/** A precondition of the running step disappeared, for example settings deleted in another tab. */
class DictationUnavailableError extends Error {
  constructor(readonly code: 'configuration_missing' | 'accounts_unavailable') {
    super(`Dictation is unavailable (${code}).`);
    this.name = 'DictationUnavailableError';
  }
}

const toErrorCode = (error: unknown, phase: DictationPhase): DictationErrorCode => {
  if (error instanceof DictationRecorderError || error instanceof DictationUnavailableError) {
    return error.code;
  }
  if (!(error instanceof OpenRouterRequestError)) return 'invalid_response';
  if (error.status === 402) return 'insufficient_credits';
  return error.code === 'model_unavailable' && phase === 'transcribing'
    ? 'transcription_model_unavailable'
    : error.code;
};

export const createDictationController = ({
  resolveConfiguration,
  resolveOptions,
  onFilled,
  startRecording = startDictationRecording,
  transcriptionClient = openRouterTranscriptionClient,
  completionClient = createOpenRouterChatCompletionClient({ timeoutMs: COMPLETION_TIMEOUT_MS }),
  getToday = () => new Date(),
}: CreateDictationControllerOptions): DictationController => {
  const listeners = new Set<(state: DictationState) => void>();
  let state: DictationState = { phase: 'idle', errorCode: null, text: '' };
  let recording: DictationRecording | null = null;
  // Replaced by every cancellation, so a late result of an abandoned run is recognized and ignored.
  let run = new AbortController();

  const publish = (patch: Partial<DictationState>): void => {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener(state));
  };

  const cancel = (): void => {
    run.abort();
    run = new AbortController();
    recording?.cancel();
    recording = null;
    publish({ phase: 'idle', errorCode: null });
  };

  /** The lists are empty while the database reloads; matching against them would drop spoken names. */
  const requireOptions = (): AddTransferOptionsState => {
    const options = resolveOptions();
    if (options.operation !== 'ready') throw new DictationUnavailableError('accounts_unavailable');
    return options;
  };

  /** Publishes failures of the current run; an abandoned run stays silent. */
  const runStep = async (step: (signal: AbortSignal) => Promise<void>): Promise<void> => {
    const { signal } = run;
    try {
      await step(signal);
    } catch (error) {
      if (!signal.aborted) publish({ phase: 'idle', errorCode: toErrorCode(error, state.phase) });
    }
  };

  const fillFromText = (): Promise<void> =>
    runStep(async (signal) => {
      const configuration = resolveConfiguration();
      const text = state.text.trim();
      if (configuration === null) throw new DictationUnavailableError('configuration_missing');
      if (text === '') return;
      publish({ phase: 'filling', errorCode: null });

      const options = requireOptions();
      const answer = await completionClient.complete(
        {
          apiKey: configuration.apiKey,
          model: configuration.transferModelId,
          reasoning: configuration.transferReasoning,
          prefersLowLatency: true,
          messages: createDictationMessages({
            text,
            today: getToday(),
            accountNames: listOwnAccounts(options).map((account) => account.name),
            categoryNames: options.categoryOptions.map((category) => category.name),
            categoryRules: configuration.transferRules,
          }),
        },
        signal,
      );
      if (signal.aborted) return;
      // Accounts may have been reloaded meanwhile, so the answer is matched against current options.
      const fields = readDictationResult(answer, requireOptions());
      publish({ phase: 'idle', errorCode: fields === null ? 'not_understood' : null });
      if (fields !== null) onFilled(fields, text);
    });

  return {
    getState: () => state,

    subscribe(listener): () => void {
      listeners.add(listener);
      listener(state);
      return () => listeners.delete(listener);
    },

    setText: (text) => publish({ text: text.slice(0, MAX_DICTATION_TEXT_LENGTH), errorCode: null }),

    startRecording: () =>
      runStep(async (signal) => {
        if (state.phase !== 'idle') return;
        publish({ phase: 'starting', errorCode: null });
        const started = await startRecording();
        if (signal.aborted) {
          started.cancel();
          return;
        }
        recording = started;
        publish({ phase: 'recording' });
      }),

    readLevel: () => recording?.readLevel() ?? 0,

    finishRecording: () =>
      runStep(async (signal) => {
        const active = recording;
        const configuration = resolveConfiguration();
        if (active === null) return;
        recording = null;
        if (!configuration?.transcriptionModelId) {
          active.cancel();
          throw new DictationUnavailableError('configuration_missing');
        }
        publish({ phase: 'transcribing' });

        const wavBase64 = await active.finish();
        if (signal.aborted) return;
        const text = await transcriptionClient.transcribe(
          { apiKey: configuration.apiKey, model: configuration.transcriptionModelId, wavBase64 },
          signal,
        );
        if (signal.aborted) return;
        if (text === '') throw new DictationRecorderError('no_speech');
        publish({ text: text.slice(0, MAX_DICTATION_TEXT_LENGTH) });
        await fillFromText();
      }),

    async fill(): Promise<void> {
      if (state.phase === 'idle') await fillFromText();
    },

    cancel,
  };
};
