import { getEnv } from '../../env';
import { ProviderError } from '../errors';

// SPEC-6-08 section 9. Speech to text for a technician's own dictation. Not a call recording.
export type Transcription = { text: string; confidence: number };

export interface SpeechAdapter {
  transcribe(audio: Uint8Array, mime: string): Promise<Transcription>;
}

/** Deterministic text for stub mode and tests; never calls a provider. */
export class StubSpeech implements SpeechAdapter {
  async transcribe(audio: Uint8Array): Promise<Transcription> {
    if (audio.byteLength === 0) throw new ProviderError('permanent', 'empty_audio', 'No audio');
    return { text: 'Stub transcript of a voice note.', confidence: 0.9 };
  }
}

/** Used to prove the "type it instead" path: always fails with a transient error. */
export class FailingSpeech implements SpeechAdapter {
  async transcribe(): Promise<Transcription> {
    throw new ProviderError('transient', 'speech_unavailable', 'Transcriber is down');
  }
}

let instance: SpeechAdapter | undefined;

/** Stub mode returns the stub; live mode has no provider until Q-20 is answered, so it is a config error. */
export function getSpeech(): SpeechAdapter {
  if (instance) return instance;
  const env = getEnv();
  if (env.PROVIDER_MODE === 'stub' || env.NODE_ENV === 'test') return (instance = new StubSpeech());
  throw new ProviderError('config', 'speech_not_configured', 'No transcription provider is set up');
}

export function setSpeech(adapter: SpeechAdapter | undefined): void {
  instance = adapter;
}
