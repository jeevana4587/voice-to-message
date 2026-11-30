import type { AppConfig } from './config';
import { checkEnglish } from './english';
import { extractPayloadWithGemini } from './geminiExtractor';
import { StepError } from './errors';
import { writeEnglishMessageWithGemini } from './messageWriter';
import type { VoiceMessagePayload } from './schema';

/** Result returned to the browser. */
export interface VoiceMessageResult {
  /** Full schema-valid payload (logged to browser console). */
  payload: VoiceMessagePayload;
  /** Written English message. */
  message: string | null;
}

/**
 * Steps 1-2 shared by recording + developer tools:
 *  (1) extract + server-validate payload from the raw Telugu transcript,
 *  (2) write English from the payload only, verify no Telugu/romanized Telugu + retry once.
 */
export async function processTranscript(
  transcript: string,
  config: AppConfig,
  options: { signal?: AbortSignal } = {},
): Promise<VoiceMessageResult> {
  const payload = await extractPayloadWithGemini(transcript, config, {
    signal: options.signal,
  });

  let message: string | null = await writeEnglishMessageWithGemini(payload, config, {
    signal: options.signal,
  });
  // safety: verify English output contains no Telugu / romanized Telugu
  if (!checkEnglish(message).ok) {
    throw new StepError('message writing', 'Message writing returned an invalid message.');
  }

  return { payload, message };
}
