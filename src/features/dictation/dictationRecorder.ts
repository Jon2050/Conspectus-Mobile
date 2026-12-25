// Browser boundary for one microphone recording; releases the microphone on every outcome.
import { bytesToBase64 } from '@shared';

import { containsSpeech, encodeWav, SPEECH_SAMPLE_RATE } from './wavEncoding';

export type DictationRecorderErrorCode =
  | 'microphone_unsupported'
  | 'microphone_denied'
  | 'microphone_unavailable'
  | 'recording_failed'
  | 'no_speech';

export class DictationRecorderError extends Error {
  constructor(readonly code: DictationRecorderErrorCode) {
    super(`Dictation recording failed (${code}).`);
    this.name = 'DictationRecorderError';
  }
}

export interface DictationRecording {
  /** Current input level from 0 to 1 for visual feedback. */
  readLevel(): number;
  /** Ends the recording and returns it as Base64 WAV. */
  finish(): Promise<string>;
  cancel(): void;
}

/** Some browsers never report the end of a recording that the system interrupted. */
const STOP_TIMEOUT_MS = 5_000;

export type StartDictationRecording = () => Promise<DictationRecording>;

export const dictationRecordingIsSupported = (): boolean =>
  typeof navigator !== 'undefined' &&
  typeof navigator.mediaDevices?.getUserMedia === 'function' &&
  typeof MediaRecorder !== 'undefined' &&
  typeof OfflineAudioContext !== 'undefined';

const requestMicrophone = async (): Promise<MediaStream> => {
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (error) {
    const name = error instanceof DOMException ? error.name : '';
    throw new DictationRecorderError(
      name === 'NotAllowedError' || name === 'SecurityError'
        ? 'microphone_denied'
        : 'microphone_unavailable',
    );
  }
};

const decodeSpeech = async (recording: Blob): Promise<Float32Array> => {
  // Decoding resamples to the rate of the context.
  const context = new OfflineAudioContext(1, 1, SPEECH_SAMPLE_RATE);
  const audio = await context.decodeAudioData(await recording.arrayBuffer());
  const samples = new Float32Array(audio.length);
  for (let channel = 0; channel < audio.numberOfChannels; channel += 1) {
    audio.getChannelData(channel).forEach((sample, index) => {
      samples[index]! += sample / audio.numberOfChannels;
    });
  }
  return samples;
};

/** The meter is decoration: recording must work even where a second audio graph is refused. */
const createLevelMeter = (stream: MediaStream): { read(): number; close(): void } => {
  try {
    const context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    context.createMediaStreamSource(stream).connect(analyser);
    void context.resume().catch(() => undefined);
    const samples = new Float32Array(analyser.fftSize);
    return {
      read(): number {
        analyser.getFloatTimeDomainData(samples);
        const energy = samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length;
        // Conversational speech reaches roughly 0.05 to 0.2.
        return Math.min(1, Math.sqrt(energy) * 6);
      },
      close: () => void context.close().catch(() => undefined),
    };
  } catch {
    return { read: () => 0, close: () => {} };
  }
};

export const startDictationRecording: StartDictationRecording = async () => {
  if (!dictationRecordingIsSupported()) {
    throw new DictationRecorderError('microphone_unsupported');
  }

  const stream = await requestMicrophone();
  const meter = createLevelMeter(stream);
  const release = (): void => {
    stream.getTracks().forEach((track) => track.stop());
    meter.close();
  };

  try {
    const recorder = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    recorder.addEventListener('dataavailable', ({ data }) => chunks.push(data));
    const stopped = new Promise<void>((resolve) => {
      recorder.addEventListener('stop', () => resolve(), { once: true });
    });
    const stop = (): void => {
      // The system may already have ended the recording, for example during a phone call.
      if (recorder.state !== 'inactive') recorder.stop();
    };
    recorder.start();

    return {
      readLevel: () => meter.read(),
      async finish(): Promise<string> {
        let samples: Float32Array;
        let timeout: ReturnType<typeof setTimeout> | undefined;
        try {
          try {
            stop();
            await Promise.race([
              stopped,
              new Promise((_, reject) => {
                timeout = setTimeout(reject, STOP_TIMEOUT_MS);
              }),
            ]);
          } finally {
            // Not earlier: closing the microphone first could cut off the last syllable.
            clearTimeout(timeout);
            release();
          }
          samples = await decodeSpeech(new Blob(chunks, { type: recorder.mimeType }));
        } catch {
          throw new DictationRecorderError('recording_failed');
        }
        if (!containsSpeech(samples)) throw new DictationRecorderError('no_speech');
        return bytesToBase64(encodeWav(samples));
      },
      cancel(): void {
        try {
          stop();
        } catch {
          // The abandoned recording is of no interest.
        } finally {
          release();
        }
      },
    };
  } catch {
    release();
    throw new DictationRecorderError('recording_failed');
  }
};
