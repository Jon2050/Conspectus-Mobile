# Dictation model qualification, 2026-12-24 and 2026-12-25

This record explains which speech models `src/openrouter/transcriptionModels.ts` offers and how the
transfer models handled the dictation prompt. All sentences, accounts and categories were fictional. The
complete run cost about $0.054.

## Method

Speech recognition used German text-to-speech with three voices, filler words, pauses of up to 0.9
seconds, self-corrections, colloquial amounts and added noise. Real voices and accents were not tested.

1. One 38-second mix per model, checked for 13 key facts such as amounts, shops and accounts.
2. The finalists: three faster, noisier clips of 4 to 10 seconds. Speed is the median response time.
3. Every offered model once in the built app: Chromium played a clip as microphone input, the app
   recorded, encoded and transcribed it, and `mistralai/mistral-5-flash` filled the form.

The transfer models received the shipped prompt with 7 accounts, 18 categories and 16 sentences. A
sentence counts only if date, amount, both accounts, the expected categories and, where given, the shop
are all correct.

## Offered speech models

The filter requires no meaning-changing mistake in steps 1 and 2, a current price of at most $0.30 per
hour of audio and availability for the account. Prices are from 2026-12-25; a 10-second dictation at
$0.30 per hour costs $0.0008.

| Model                                    | $/hour | Key facts | Median | Observation                       |
| ---------------------------------------- | ------ | --------- | ------ | --------------------------------- |
| `microsoft/mai-transcribe-2.5`           | 0.10   | 13/13     | 0.6 s  | Very clean text, recommended      |
| `mistralai/voxtral-mini-transcribe-3-1`  | 0.21   | 13/13     | 0.6 s  | Most consistent response time     |
| `mistralai/voxtral-small-transcribe-3-1` | 0.24   | 13/13     | 0.7 s  | Very clean text                   |
| `assemblyai/universal-3-6-pro`           | 0.30   | 13/13     | 0.6 s  | One slower response of 1.1 s      |
| `cohere/transcribe-2`                    | 0.09   | 13/13     | 0.8 s  | Consistent response time          |
| `moondream/parakeet-ultra`               | 0.06   | 13/13     | 0.8 s  | One slower response of 1.4 s      |
| `nvidia/parakeet-tdt-0.6b-v3`            | 0.06   | 13/13     | 0.8 s  | One slower response of 1.1 s      |
| `elevenlabs/scribe-v3`                   | 0.20   | 13/13     | 1.0 s  | Slower than cheaper models        |
| `fish-audio/transcribe-2-pro:free`       | 0      | 13/13     | 1.5 s  | Free, adds removable speaker tags |

In step 3 all nine produced a completely correct form. The time from tapping Stop to the filled form was
2.2 to 4.8 seconds, including both requests.

## Speech models not offered

| Model                                                                                   | Reason                                                              |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `cohere/transcribe-2-nano`                                                              | Misspelled words ("Footcorn")                                       |
| `openai/gpt-transcribe`, `openai/gpt-4o-mini-transcribe`                                | One changed term each ("3D-Entschampoo")                            |
| `openai/whisper-large-v3`, `openai/whisper-large-v3-turbo`                              | Invented or changed words, slow outliers                            |
| `nvidia/nemotron-3.5-transcribe`, `x-ai/grok-stt-2.0`, `deepgram/nova-3`                | 12 of 13 facts                                                      |
| `inworld/inworld-stt-1.5`, `qwen/qwen3-asr-1.7b`                                        | 11 of 13 facts                                                      |
| `mistralai/voxtral-mini-3b-2507`, `qwen/qwen-audio-3.1-asr-flash`                       | 13 of 13 facts, but almost 3 s                                      |
| `google/gemini-3.5-transcribe`                                                          | Misheard "N26" as "meinen 26", billed per token                     |
| `meta/muse-voice-transcribe-1.0`, `nvidia/nemotron-3.5-asr-streaming-multilingual-0.6b` | Timed out                                                           |
| Remaining catalog entries                                                               | Not measured: older, batch, special-purpose or over the price limit |

## Transfer models with the dictation prompt

Settings offers these under the existing transfer-model filter, which dictation does not change.

| Model                                                | Reasoning | Correct | Median | Cost per dictation |
| ---------------------------------------------------- | --------- | ------- | ------ | ------------------ |
| `meta/muse-ember-1.1`                                | minimal   | 16/16   | 0.9 s  | $0.00008           |
| `mistralai/mistral-5-flash`                          | low       | 16/16   | 1.5 s  | $0.00012           |
| `subquadratic/subq-savant-1.5`                       | minimal   | 16/16   | 2.4 s  | $0.00013           |
| `deepseek/deepseek-v4.1-flash-1214`                  | none      | 15/16   | 0.6 s  | $0.00028           |
| `nvidia/nemotron-3.5-super-vl:free`                  | none      | 11/16   | 1.7 s  | free               |
| `nvidia/nemotron-3.5-lightning:free`                 | none      | 3/8     | 1.2 s  | free               |
| `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | none      | 3/8     | 1.3 s  | free               |

- `particle-ai/particle-1:free` answered 7 of 24 requests, all of them correctly; the rest were
  rejected as rate-limited by the provider.
- Both free Gemma 4 models, `prime-intellect/intellect-4:free` and `z-ai/glm-5.3:free` were rate-limited
  for every request. `nvidia/nemotron-3-ultra-550b-a55b:free` returned 404 and
  `recursive/flint-v1.1:free` exceeded 30 seconds.
- `liquid/lfm-3-1.7b:free` and `scaledown/toolcall:free` were not measured.

Free transfer models are therefore usable for dictation only with patience and a closer check of the
form. One hundred dictations with a paid model cost between one and three cents.
