// Verifies the dictation run from recording to filled fields, including failures and cancellation.
import { describe, expect, it, vi } from 'vitest';
import { OpenRouterRequestError } from '@openrouter';

import type { ReadyDictationConfiguration } from '../receipt';
import type { AddTransferOptionsState } from '../transfers/transferOptions';
import { createDictationController, type DictationState } from './dictationController';
import { DictationRecorderError } from './dictationRecorder';

const CONFIGURATION: ReadyDictationConfiguration = {
  apiKey: 'key',
  transcriptionModelId: 'speech-model',
  transferModelId: 'text-model',
  transferRules: 'Regeln',
};
const OPTIONS: AddTransferOptionsState = {
  operation: 'ready',
  fromAccountOptions: [
    { accountId: 1, name: 'Einnahmen', accountTypeId: 1 },
    { accountId: 10, name: 'N26', accountTypeId: 3 },
  ],
  toAccountOptions: [{ accountId: 2, name: 'Ausgaben', accountTypeId: 2 }],
  categoryOptions: [{ categoryId: 20, name: 'Einkauf' }],
  error: null,
};
const ANSWER = JSON.stringify({ kind: 'expense', name: 'Brot', amount: '3,50', account: 'N26' });

const setup = (
  overrides: {
    finish?: () => Promise<string>;
    transcribe?: () => Promise<string>;
    complete?: () => Promise<string>;
    startRecording?: () => Promise<never>;
    resolveOptions?: () => AddTransferOptionsState;
    resolveConfiguration?: () => ReadyDictationConfiguration | null;
  } = {},
) => {
  const cancelRecording = vi.fn();
  const onFilled = vi.fn();
  const transcribe = vi.fn(overrides.transcribe ?? (async () => 'Brot für 3,50 mit N26'));
  const complete = vi.fn(overrides.complete ?? (async () => ANSWER));
  const controller = createDictationController({
    resolveConfiguration: overrides.resolveConfiguration ?? (() => CONFIGURATION),
    resolveOptions: overrides.resolveOptions ?? (() => OPTIONS),
    onFilled,
    startRecording:
      overrides.startRecording ??
      (async () => ({
        readLevel: () => 0.5,
        finish: overrides.finish ?? (async () => 'wav'),
        cancel: cancelRecording,
      })),
    transcriptionClient: { transcribe },
    completionClient: { complete },
  });
  const phases: DictationState['phase'][] = [];
  controller.subscribe(({ phase }) => {
    if (phases.at(-1) !== phase) phases.push(phase);
  });
  return { controller, onFilled, transcribe, complete, cancelRecording, phases };
};

describe('createDictationController', () => {
  it('records, transcribes and fills the form in one run', async () => {
    const { controller, onFilled, transcribe, complete, phases } = setup();
    await controller.startRecording();
    await controller.finishRecording();

    expect(phases).toEqual(['idle', 'starting', 'recording', 'transcribing', 'filling', 'idle']);
    expect(transcribe).toHaveBeenCalledWith(
      { apiKey: 'key', model: 'speech-model', wavBase64: 'wav' },
      expect.any(AbortSignal),
    );
    expect(complete).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'text-model', prefersLowLatency: true }),
      expect.any(AbortSignal),
    );
    expect(onFilled).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name: 'Brot', amount: '3,50€', fromAccountId: 10, toAccountId: 2 }),
      'Brot für 3,50 mit N26',
    );
  });

  it('sends only own account names and category names, never primary accounts', async () => {
    const { controller, complete } = setup();
    controller.setText('Brot');
    await controller.fill();

    const [{ messages }] = complete.mock.calls[0] as unknown as [
      { messages: { content: string }[] },
    ];
    expect(JSON.parse(messages[1]!.content)).toMatchObject({
      accounts: ['N26'],
      categories: ['Einkauf'],
      categoryRules: 'Regeln',
    });
  });

  it('keeps the recognized text after a model failure, so only filling is repeated', async () => {
    let attempts = 0;
    const { controller, onFilled, transcribe } = setup({
      complete: async () => {
        attempts += 1;
        if (attempts === 1) throw new OpenRouterRequestError('timeout');
        return ANSWER;
      },
    });
    await controller.startRecording();
    await controller.finishRecording();
    expect(controller.getState()).toEqual({
      phase: 'idle',
      errorCode: 'timeout',
      text: 'Brot für 3,50 mit N26',
    });

    await controller.fill();
    expect(onFilled).toHaveBeenCalledOnce();
    expect(transcribe).toHaveBeenCalledOnce();
  });

  it.each([
    ['missing credit', new OpenRouterRequestError('auth_error', 402), 'insufficient_credits'],
    [
      'a removed speech model',
      new OpenRouterRequestError('model_unavailable', 404),
      'transcription_model_unavailable',
    ],
  ])('explains %s during transcription', async (_, error, errorCode) => {
    const { controller, complete } = setup({ transcribe: () => Promise.reject(error) });
    await controller.startRecording();
    await controller.finishRecording();
    expect(controller.getState()).toMatchObject({ phase: 'idle', errorCode });
    expect(complete).not.toHaveBeenCalled();
  });

  it('sends nothing when the recording is silent and nothing on when no words were heard', async () => {
    const silent = setup({
      finish: () => Promise.reject(new DictationRecorderError('no_speech')),
    });
    await silent.controller.startRecording();
    await silent.controller.finishRecording();
    expect(silent.controller.getState().errorCode).toBe('no_speech');
    expect(silent.transcribe).not.toHaveBeenCalled();

    const wordless = setup({ transcribe: async () => '' });
    await wordless.controller.startRecording();
    await wordless.controller.finishRecording();
    expect(wordless.controller.getState().errorCode).toBe('no_speech');
    expect(wordless.complete).not.toHaveBeenCalled();
  });

  it('reports a denied microphone and an answer without a transfer', async () => {
    const denied = setup({
      startRecording: () => Promise.reject(new DictationRecorderError('microphone_denied')),
    });
    await denied.controller.startRecording();
    expect(denied.controller.getState()).toMatchObject({
      phase: 'idle',
      errorCode: 'microphone_denied',
    });

    const unclear = setup({ complete: async () => '{}' });
    unclear.controller.setText('Hallo');
    await unclear.controller.fill();
    expect(unclear.controller.getState().errorCode).toBe('not_understood');
    expect(unclear.onFilled).not.toHaveBeenCalled();
  });

  it('does not drop spoken names when accounts reload while the model answers', async () => {
    let options = OPTIONS;
    const { controller, onFilled } = setup({
      resolveOptions: () => options,
      complete: async () => {
        options = { ...OPTIONS, operation: 'loading', fromAccountOptions: [] };
        return ANSWER;
      },
    });
    controller.setText('Brot');
    await controller.fill();
    expect(onFilled).not.toHaveBeenCalled();
    expect(controller.getState()).toMatchObject({
      errorCode: 'accounts_unavailable',
      text: 'Brot',
    });
  });

  it.each(['recording', 'transcribing'])(
    'ends the run when the settings are deleted while %s',
    async (phase) => {
      let configuration: ReadyDictationConfiguration | null = CONFIGURATION;
      const { controller, cancelRecording } = setup({
        resolveConfiguration: () => configuration,
        transcribe: async () => {
          configuration = null;
          return 'Brot';
        },
      });
      await controller.startRecording();
      if (phase === 'recording') configuration = null;
      await controller.finishRecording();
      expect(controller.getState()).toMatchObject({
        phase: 'idle',
        errorCode: 'configuration_missing',
      });
      expect(cancelRecording).toHaveBeenCalledTimes(phase === 'recording' ? 1 : 0);
    },
  );

  it('ignores a second fill while the first one is running', async () => {
    const { controller, onFilled, complete } = setup();
    controller.setText('Brot');
    await Promise.all([controller.fill(), controller.fill()]);
    expect(complete).toHaveBeenCalledOnce();
    expect(onFilled).toHaveBeenCalledOnce();
  });

  it('releases the microphone and ignores late results after cancellation', async () => {
    const recording = setup();
    await recording.controller.startRecording();
    recording.controller.cancel();
    expect(recording.cancelRecording).toHaveBeenCalledOnce();

    let resolveAnswer: (answer: string) => void = () => {};
    const filling = setup({
      complete: () => new Promise((resolve) => (resolveAnswer = resolve)),
    });
    filling.controller.setText('Brot');
    const pending = filling.controller.fill();
    filling.controller.cancel();
    resolveAnswer(ANSWER);
    await pending;
    expect(filling.onFilled).not.toHaveBeenCalled();
    expect(filling.controller.getState()).toMatchObject({ phase: 'idle', errorCode: null });
  });

  it('releases a microphone that is granted only after cancellation', async () => {
    const { controller, cancelRecording } = setup();
    const pending = controller.startRecording();
    controller.cancel();
    await pending;
    expect(cancelRecording).toHaveBeenCalledOnce();
    expect(controller.getState().phase).toBe('idle');
  });
});
