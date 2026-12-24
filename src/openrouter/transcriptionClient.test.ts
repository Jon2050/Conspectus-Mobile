// Verifies the transcription wire format and transcript cleanup.
import { describe, expect, it, vi } from 'vitest';

import {
  createOpenRouterTranscriptionClient,
  OPENROUTER_TRANSCRIPTIONS_URL,
} from './transcriptionClient';

const request = { apiKey: 'secret', model: 'provider/speech', wavBase64: 'UklGRg==' };
const clientReturning = (payload: unknown, status = 200) =>
  createOpenRouterTranscriptionClient({
    fetch: async () => new Response(JSON.stringify(payload), { status }),
  });

describe('createOpenRouterTranscriptionClient', () => {
  it('sends German WAV audio with the key only in the header', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response('{"text":"Hallo"}'));
    await createOpenRouterTranscriptionClient({ fetch: fetchMock }).transcribe(request);

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(OPENROUTER_TRANSCRIPTIONS_URL);
    expect(init).toMatchObject({
      method: 'POST',
      cache: 'no-store',
      credentials: 'omit',
      headers: { Authorization: 'Bearer secret' },
    });
    expect(JSON.parse(String(init?.body))).toEqual({
      model: 'provider/speech',
      language: 'de',
      input_audio: { data: 'UklGRg==', format: 'wav' },
    });
  });

  it('removes speaker markers and line breaks from the transcript', async () => {
    await expect(
      clientReturning({
        text: '<|speaker:0|> 7,68 Euro\n beim Bäcker. <|speaker:1|> Bar.',
      }).transcribe(request),
    ).resolves.toBe('7,68 Euro beim Bäcker. Bar.');
  });

  it('rejects a response without text and keeps the status of missing credit', async () => {
    await expect(clientReturning({ result: 'x' }).transcribe(request)).rejects.toMatchObject({
      code: 'invalid_response',
    });
    await expect(
      clientReturning({ error: { code: 402, message: 'credits' } }, 402).transcribe(request),
    ).rejects.toMatchObject({ status: 402 });
  });
});
