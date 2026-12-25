// Verifies that the microphone is released and the run ends when the browser misbehaves.
import { afterEach, describe, expect, it, vi } from 'vitest';

import { startDictationRecording } from './dictationRecorder';

const installBrowser = (stopRecorder: () => void) => {
  const stopTrack = vi.fn();
  vi.stubGlobal('navigator', {
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop: stopTrack }] }) },
  });
  vi.stubGlobal('OfflineAudioContext', class {});
  vi.stubGlobal(
    'MediaRecorder',
    class extends EventTarget {
      state = 'inactive';
      start(): void {
        this.state = 'recording';
      }
      stop = stopRecorder;
    },
  );
  return stopTrack;
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('startDictationRecording', () => {
  it('releases the microphone at once and gives up when the recording never ends', async () => {
    vi.useFakeTimers();
    const stopTrack = installBrowser(() => {});
    const recording = await startDictationRecording();

    const result = expect(recording.finish()).rejects.toMatchObject({ code: 'recording_failed' });
    expect(stopTrack).toHaveBeenCalledOnce();
    await vi.runAllTimersAsync();
    await result;
  });

  it('releases the microphone even when stopping the recorder fails', async () => {
    const stopTrack = installBrowser(() => {
      throw new Error('stop failed');
    });
    const recording = await startDictationRecording();

    await expect(recording.finish()).rejects.toMatchObject({ code: 'recording_failed' });
    expect(stopTrack).toHaveBeenCalled();
  });
});
