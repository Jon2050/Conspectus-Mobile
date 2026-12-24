// Verifies the WAV header, sample conversion and silence detection.
import { describe, expect, it } from 'vitest';

import { containsSpeech, encodeWav } from './wavEncoding';

describe('encodeWav', () => {
  it('writes a mono 16 kHz PCM file and clamps overdriven samples', () => {
    const bytes = encodeWav(new Float32Array([0, 1, -1, 2]));
    const view = new DataView(bytes.buffer);
    const text = (start: number, end: number) =>
      new TextDecoder().decode(bytes.subarray(start, end));

    expect([text(0, 4), text(8, 16), text(36, 40)]).toEqual(['RIFF', 'WAVEfmt ', 'data']);
    expect(view.getUint32(4, true)).toBe(bytes.length - 8);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(16_000);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getUint32(40, true)).toBe(8);
    expect([44, 46, 48, 50].map((offset) => view.getInt16(offset, true))).toEqual([
      0, 32767, -32767, 32767,
    ]);
  });
});

describe('containsSpeech', () => {
  const tone = (length: number, amplitude: number) =>
    Float32Array.from({ length }, (_, index) => Math.sin(index / 5) * amplitude);

  it('finds a short word within a long pause', () => {
    const samples = new Float32Array(32_000);
    samples.set(tone(1_600, 0.1), 20_000);
    expect(containsSpeech(samples)).toBe(true);
  });

  it('rejects empty and practically silent recordings', () => {
    expect(containsSpeech(new Float32Array(0))).toBe(false);
    expect(containsSpeech(tone(16_000, 0.001))).toBe(false);
  });
});
