import type { AppConfig } from './config';
import { StepError } from './errors';

/**
 * Sarvam Text-to-Speech REST. https://docs.sarvam.ai/api-reference/text-to-speech/convert
 * `POST https://api.sarvam.ai/text-to-speech`, JSON, `api-subscription-key`.
 * `language_code=te-IN`, `model=$SARVAM_TTS_MODEL`, `speaker=$SARVAM_TTS_SPEAKER`.
 * Response `audios[]` base64 WAV; decode. NOTHING stored on server; no caching.
 */

const SARVAM_TTS_URL = 'https://api.sarvam.ai/text-to-speech';
const TTS_LANGUAGE_CODE = 'te-IN';
const TTS_TIMEOUT_MS = 30_000;
export const SARVAM_TTS_MAX_CHARS = 2500;

export interface SynthesizedAudio {
  /** base64-encoded WAV. */
  base64: string;
  mimeType: string;
}

export async function synthesizeTelugu(
  text: string,
  config: AppConfig & { sarvamTtsModel: string; sarvamTtsSpeaker: string },
  options: { signal?: AbortSignal } = {},
): Promise<SynthesizedAudio> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TTS_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  if (options.signal) { if (options.signal.aborted) controller.abort(); else options.signal.addEventListener('abort', onAbort, { once: true }); }

  let response: Response;
  try {
    response = await fetch(SARVAM_TTS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'api-subscription-key': config.sarvamApiKey },
      body: JSON.stringify({
        text,
        language_code: TTS_LANGUAGE_CODE,
        speaker: config.sarvamTtsSpeaker,
        model: config.sarvamTtsModel,
        output_audio_codec: 'wav',
        enable_cached_responses: false, // store nothing / no caching
      }),
      signal: controller.signal,
    });
  } catch {
    throw new StepError('message writing', 'Audio could not be generated.');
  } finally {
    clearTimeout(timer);
    if (options.signal) options.signal.removeEventListener('abort', onAbort);
  }

  if (response.status === 429) {
    // Sarvam rate limit -> friendly; never reveal internals
    throw new StepError('message writing', 'try again in a minute', 429);
  }
  if (!response.ok) {
    throw new StepError('message writing', 'Audio could not be generated.');
  }

  let body: { audios?: unknown };
  try { body = (await response.json()) as { audios?: unknown }; } catch { throw new StepError('message writing', 'Audio could not be generated.'); }

  const audios = body.audios;
  if (!Array.isArray(audios) || typeof audios[0] !== 'string' || audios[0].length === 0) {
    throw new StepError('message writing', 'Audio could not be generated.');
  }

  return { base64: audios[0], mimeType: 'audio/wav' };
}
