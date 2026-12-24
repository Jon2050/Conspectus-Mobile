// Prepares recorded speech as the one audio format every transcription provider accepts.
export const SPEECH_SAMPLE_RATE = 16_000;
const HEADER_BYTES = 44;
const LEVEL_WINDOW_SAMPLES = SPEECH_SAMPLE_RATE / 10;
// Speech after automatic gain control is far above this; a muted or covered microphone is below.
const SILENCE_LEVEL = 0.004;

/** Speech models invent sentences for silent audio, so silence must never be sent. */
export const containsSpeech = (samples: Float32Array): boolean => {
  for (let start = 0; start < samples.length; start += LEVEL_WINDOW_SAMPLES) {
    const window = samples.subarray(start, start + LEVEL_WINDOW_SAMPLES);
    const energy = window.reduce((sum, sample) => sum + sample * sample, 0) / window.length;
    if (Math.sqrt(energy) >= SILENCE_LEVEL) return true;
  }
  return false;
};

/** Writes mono 16-bit PCM with the canonical 44-byte header. */
export const encodeWav = (samples: Float32Array): Uint8Array => {
  const dataBytes = samples.length * 2;
  const bytes = new Uint8Array(HEADER_BYTES + dataBytes);
  const view = new DataView(bytes.buffer);
  const writeText = (offset: number, text: string): void =>
    bytes.set(new TextEncoder().encode(text), offset);

  writeText(0, 'RIFF');
  view.setUint32(4, HEADER_BYTES - 8 + dataBytes, true);
  writeText(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SPEECH_SAMPLE_RATE, true);
  view.setUint32(28, SPEECH_SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, 'data');
  view.setUint32(40, dataBytes, true);
  samples.forEach((sample, index) => {
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(HEADER_BYTES + index * 2, Math.round(clamped * 0x7fff), true);
  });
  return bytes;
};
