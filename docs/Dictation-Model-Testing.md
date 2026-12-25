# Dictation model testing

This is the register of all models tested for dictated transfers and the procedure for testing new ones.
A model with a result here does not need to be tested again; add new candidates to the tables with
their test date. `src/openrouter/transcriptionModels.ts` contains exactly the speech models that passed.

Settings offers a speech model only if it

1. passed every test below,
2. currently costs less than $0.20 per hour of audio, and
3. is currently available in the account's OpenRouter catalog.

Conditions 2 and 3 are checked against the live catalog whenever Settings opens. A model that passed but
is too expensive appears by itself once its price drops. A new model needs a test and an app update.

## Speech models that passed

Tested on 2026-12-24 and 2026-12-25. Prices are from 2026-12-25; ten seconds at $0.10 per hour cost
$0.0003. Test 2 lists the clips h1, h2 and h3; Settings shows their median.

| Model                                    | $/hour | Offered | Test 1           | Test 2 in ms      | Observation                       |
| ---------------------------------------- | ------ | ------- | ---------------- | ----------------- | --------------------------------- |
| `microsoft/mai-transcribe-2.5`           | 0.10   | yes     | 13/13 in 1536 ms | 1117 / 585 / 590  | Very clean text, recommended      |
| `cohere/transcribe-2`                    | 0.09   | yes     | 13/13 in 1503 ms | 663 / 762 / 770   | Consistent response time          |
| `moondream/parakeet-ultra`               | 0.06   | yes     | 13/13 in 1670 ms | 690 / 1385 / 803  | Cheap                             |
| `nvidia/parakeet-tdt-0.6b-v3`            | 0.06   | yes     | 13/13 in 1499 ms | 1059 / 773 / 583  | Cheap                             |
| `fish-audio/transcribe-2-pro:free`       | 0      | yes     | 13/13 in 2630 ms | 1488 / 885 / 1674 | Free, adds removable speaker tags |
| `elevenlabs/scribe-v3`                   | 0.20   | price   | 13/13 in 2107 ms | 1032 / 807 / 974  | Exactly at the excluded limit     |
| `mistralai/voxtral-mini-transcribe-3-1`  | 0.21   | price   | 13/13 in 1375 ms | 653 / 493 / 591   | Fastest and very consistent       |
| `mistralai/voxtral-small-transcribe-3-1` | 0.24   | price   | 13/13 in 1271 ms | 735 / 1193 / 582  | Very clean text                   |
| `assemblyai/universal-3-6-pro`           | 0.30   | price   | 13/13 in 986 ms  | 627 / 1144 / 563  |                                   |

All nine also passed test 3. The time from tapping Stop to the filled form was 2.2 to 4.8 seconds.

## Speech models that failed

| Model                                                 | Test | Result                                                |
| ----------------------------------------------------- | ---- | ----------------------------------------------------- |
| `cohere/transcribe-2-nano`                            | 2    | Changed a word ("Footcorn" for Popcorn)               |
| `openai/gpt-transcribe`                               | 2    | Changed the purchase ("3D-Entschampoo")               |
| `openai/gpt-4o-mini-transcribe`                       | 2    | Changed the account ("Target Geld" for Tagesgeld)     |
| `openai/whisper-large-v3`                             | 2    | Invented and changed words ("Los, hopp komm!", "3DM") |
| `openai/whisper-large-v3-turbo`                       | 1    | 12/13, missed the amount 12,50                        |
| `nvidia/nemotron-3.5-transcribe`                      | 1    | 12/13, missed N26                                     |
| `x-ai/grok-stt-2.0`                                   | 1    | 12/13, missed "bar bezahlt"                           |
| `deepgram/nova-3`                                     | 1    | 12/13, missed N26                                     |
| `inworld/inworld-stt-1.5`                             | 1    | 11/13, missed Rewe and N26                            |
| `qwen/qwen3-asr-1.7b`                                 | 1    | 11/13, missed Rewe and N26                            |
| `google/gemini-3.5-transcribe`                        | 1    | Heard "meinen 26" for "mein N26"; bills per token     |
| `qwen/qwen-audio-3.1-asr-flash`                       | 1    | 13/13, but 3.0 s; bills per token                     |
| `mistralai/voxtral-mini-3b-2507`                      | 1    | 13/13, but 2.8 s                                      |
| `meta/muse-voice-transcribe-1.0`                      | 1    | No answer within 12 s                                 |
| `nvidia/nemotron-3.5-asr-streaming-multilingual-0.6b` | 1    | No answer within 12 s                                 |

## Speech models not tested

These were in the catalog on 2026-12-25 but were skipped as older, batch, special-purpose or too
expensive: `assemblyai/universal-3-5-pro`, `elevenlabs/scribe-v2`, `elevenlabs/scribe-v2-medical`,
`fish-audio/transcribe-1`, `fish-audio/transcribe-1-pro`, `google/chirp-3`,
`microsoft/azure-llm-speech`, `microsoft/mai-transcribe-2`, `mistralai/voxtral-mini-transcribe`,
`mistralai/voxtral-mini-transcribe-3-0`, `mistralai/voxtral-small-transcribe-3-0`,
`mistralai/voxtral-small-24b-2507-stt`, all `mistralai/*:batch` variants, `openai/gpt-4o-transcribe`,
`openai/whisper-1`, `qwen/qwen-audio-3.1-asr-flash-filetrans`, `qwen/qwen3-asr-0.6b` and
`stepfun/stepaudio-3-asr-max`.

## Testing another speech model

List the current catalog with
`GET https://openrouter.ai/api/v1/models/user?output_modalities=transcription` and the header
`Authorization: Bearer <key>`. Most prices are USD per second; Microsoft models state USD per hour.

OpenRouter reserves $0.50 of credit per running audio request, even for free models. Send requests one
after another and wait after a timeout, otherwise HTTP 402 looks like a model failure.

### Test audio

The clips use the Windows voices Microsoft Katja, Stefan and Hedda, so they can be recreated exactly.
Speak each text with `System.Speech` as SSML (`xml:lang='de-DE'`, `<prosody rate='+12%'>`) into
`NN-raw.wav`.

| Clip | Voice  | Text                                                                                                                                                 |
| ---- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 02   | Stefan | Ähm, also, ich hab gestern, `<break time='900ms'/>` warte mal, bei Rewe eingekauft, für, äh, dreiundvierzig Euro zwanzig, mit der Sparkasse bezahlt. |
| 03   | Hedda  | Tanken, `<break time='700ms'/>` bei Aral, fünfundsechzig Euro, nein Quatsch, sechsundfünfzig Euro neunzig, Kreditkarte.                              |
| 04   | Stefan | Zwölf fuffzig beim Dönerladen, bar bezahlt, Kategorie Restaurant Bar.                                                                                |
| 06   | Hedda  | Gehalt ist gekommen, zweitausendvierhundertachtzig Euro und dreizehn Cent, auf mein N sechsundzwanzig.                                               |
| 07   | Katja  | Letzten Freitag im Kino, zwei Karten für, für vierundzwanzig Euro, plus Popcorn, also insgesamt einunddreißig Euro fünfzig, mit Kreditkarte.         |
| 08   | Stefan | Bei dm Shampoo und Waschmittel, elf Euro fünfundneunzig, Sparkasse.                                                                                  |
| 09   | Hedda  | Hundert Euro vom N sechsundzwanzig aufs Tagesgeld umgebucht, am zwanzigsten Dezember.                                                                |

Clips 02, 03, 04 and 06 get brown noise, with the clip number as seed (here 2), and are then joined with
0.8-second pauses to `mix.wav` (38 seconds):

```bash
ffmpeg -i 02-raw.wav -f lavfi -i "anoisesrc=color=brown:amplitude=0.05:seed=2" -filter_complex \
  "[0]highpass=f=120,lowpass=f=6500,volume=0.7[a];[a][1]amix=inputs=2:duration=first:normalize=0" \
  -ar 16000 -ac 1 -c:a pcm_s16le 02.wav
ffmpeg -i 02.wav -i 03.wav -i 04.wav -i 06.wav -filter_complex \
  "[0]apad=pad_dur=0.8[a];[1]apad=pad_dur=0.8[b];[2]apad=pad_dur=0.8[c];[a][b][c][3]concat=n=4:v=0:a=1" \
  -ar 16000 -ac 1 mix.wav
```

Clips 07, 09 and 08 become the faster, noisier `h1.wav`, `h2.wav` and `h3.wav` with the seeds 5, 6 and 7:

```bash
ffmpeg -i 07-raw.wav -f lavfi -i "anoisesrc=color=pink:amplitude=0.12:seed=5" -filter_complex \
  "[0]atempo=1.2,highpass=f=200,lowpass=f=5000,volume=0.5[a];[a][1]amix=inputs=2:duration=first:normalize=0" \
  -ar 16000 -ac 1 h1.wav
```

### Tests

Send every clip as the app does: `POST https://openrouter.ai/api/v1/audio/transcriptions` with
`{"model", "language": "de", "input_audio": {"data": "<Base64 WAV>", "format": "wav"}}`.

1. **Facts:** Transcribe `mix.wav` within 12 seconds. The text must contain all 13 facts: gestern, Rewe,
   43,20, Sparkasse, Aral, 56,90, Kreditkarte, 12,50, Döner, bar bezahlt, Restaurant, 2480 and N26.
   Equivalent spellings such as "43 Euro 20" or "12:50" count. The response must not take longer than
   2.7 seconds; the slowest model that passed needed 2.63 seconds.
2. **Noise and speed:** Transcribe `h1.wav`, `h2.wav` and `h3.wav` one after another. No word may be
   changed in a way that alters the booking, its description or an account, and the median response time
   must not exceed 1.5 seconds. Read the text; keywords alone miss errors such as "Footcorn".
3. **App:** Build the app and open `#/add?mode=dictate` in Chromium started with
   `--use-fake-ui-for-media-stream --use-fake-device-for-media-stream` and
   `--use-file-for-fake-audio-capture=<clip>.wav%noloop`. Select the model and let the app record a clip.
   Every form field must be correct.

If all three pass, add the model with its median response time to `QUALIFIED_MODELS` in order of
recommendation, and record the result here. Record failures as well.

The voices are synthetic. Real voices, dialects and rooms have not been measured systematically.

## Transfer models with the dictation prompt

Settings offers transfer models under the rules of receipt scanning; this table does not filter them. Each
model received the shipped prompt with 7 fictional accounts, 18 categories and 16 sentences like those
above, with `provider: {"sort": "latency"}`. A sentence counts only if date, amount, both accounts, the
expected categories and, where given, the shop are all correct.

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
- Not conclusive because every request was rate-limited: `google/gemma-4-26b-a4b-it:free`,
  `google/gemma-4-31b-it:free`, `prime-intellect/intellect-4:free` and `z-ai/glm-5.3:free`.
- `nvidia/nemotron-3-ultra-550b-a55b:free` returned 404; `recursive/flint-v1.1:free` exceeded 30 seconds.
- Not tested: `liquid/lfm-3-1.7b:free` and `scaledown/toolcall:free`.

All tests together cost about $0.054.
