import WebSocket from 'ws';
import type { AppConfig } from './config';
import { StepError } from './errors';

/**
 * Sarvam speech-to-text (previous Saaras V4 path; NOT Dictate).
 * Realtime streaming endpoint, model from `SARVAM_STT_MODEL` (e.g. saaras:v4),
 * `language_code=te-IN`, TRANSCRIPTION (`mode=codemix`), NOT translation.
 * Returns the raw Telugu transcript; Gemini separates instruction from message.
 */

const SARVAM_REALTIME_WS_URL = 'wss://api.sarvam.ai/speech-to-text-realtime/ws';
const CHUNK_BYTE_SIZE = 8000; // 250ms of 16kHz mono 16-bit PCM
const STT_TIMEOUT_MS = 45_000;
const LANGUAGE_CODE = 'auto'; // detect; only Telugu accepted
const TELUGU_LANG = 'te-IN';
const STT_MODE = 'codemix'; // transcription, NOT `translate`; Telugu kept

interface SarvamServerMessage {
  event?: string;
  text?: string;
  is_fatal?: boolean;
  language?: string;
  language_code?: string;
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>): Promise<void> {
  return new Promise((resolve, reject) => {
    if (ws.readyState !== WebSocket.OPEN) {
      reject(new StepError('speech-to-text', 'Speech-to-text connection closed.'));
      return;
    }
    ws.send(JSON.stringify(payload), (err) => {
      if (err) reject(new StepError('speech-to-text', 'Speech-to-text failed.'));
      else resolve();
    });
  });
}

function isTeluguLang(lang: string): boolean {
  const l = lang.trim().toLowerCase();
  return l === 'te' || l.startsWith('te-') || l === 'telugu';
}

function yieldTick(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

export interface SarvamTranscribeOptions {
  signal?: AbortSignal;
}

export function transcribeWithSarvamRealtime(
  pcm: Buffer,
  config: AppConfig,
  wsUrlOverride = SARVAM_REALTIME_WS_URL,
  options: SarvamTranscribeOptions = {},
): Promise<string> {
  const url = new URL(wsUrlOverride);
  url.searchParams.set('language_code', LANGUAGE_CODE);
  url.searchParams.set('model', config.sarvamSttModel);
  url.searchParams.set('mode', STT_MODE);
  url.searchParams.set('stream_type', 'simulated');
  url.searchParams.set('endpointing', 'manual');
  url.searchParams.set('encoding', 'linear16');
  url.searchParams.set('sample_rate', '16000');

  return new Promise((resolve, reject) => {
    let settled = false;
    let detectedLang: string | null = null;
    const finalSegments: string[] = [];

    const ws = new WebSocket(url.toString(), {
      headers: { 'Api-Subscription-Key': config.sarvamApiKey },
    });

    const cleanup = () => {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.terminate();
      }
    };

    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new StepError('speech-to-text', message));
    };

    const succeed = () => {
      if (settled) return;
      // Telugu-only: reject other languages; NEVER translate them
      if (detectedLang && !isTeluguLang(detectedLang)) {
        fail('ONLY_TELUGU');
        return;
      }
      const transcript = finalSegments
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
        .join(' ')
        .trim();
      if (!transcript) {
        fail('No speech was detected in the recording.');
        return;
      }
      settled = true;
      cleanup();
      resolve(transcript);
    };

    const onAbort = () => fail('Speech-to-text timed out.');
    const timer = setTimeout(() => fail('Speech-to-text timed out.'), STT_TIMEOUT_MS);

    if (options.signal) {
      if (options.signal.aborted) onAbort();
      else options.signal.addEventListener('abort', onAbort, { once: true });
    }

    ws.on('open', () => {
      void (async () => {
        try {
          await sendJson(ws, { event: 'speech_start' });
          for (let offset = 0; offset < pcm.length; offset += CHUNK_BYTE_SIZE) {
            if (settled || ws.readyState !== WebSocket.OPEN) return;
            const chunk = pcm.subarray(offset, Math.min(offset + CHUNK_BYTE_SIZE, pcm.length));
            await sendJson(ws, { event: 'audio_input', audio: chunk.toString('base64') });
            await yieldTick();
          }
          if (settled || ws.readyState !== WebSocket.OPEN) return;
          await sendJson(ws, { event: 'speech_end' });
          await sendJson(ws, { event: 'end' });
        } catch {
          fail('Speech-to-text failed.');
        }
      })();
    });

    ws.on('message', (data) => {
      if (settled) return;
      let msg: SarvamServerMessage;
      try {
        msg = JSON.parse(data.toString('utf8')) as SarvamServerMessage;
      } catch {
        return;
      }
      if (msg.event === 'transcript.final' && typeof msg.text === 'string') {
        finalSegments.push(msg.text);
        const lang = msg.language ?? msg.language_code;
        if (typeof lang === 'string' && lang.length > 0) detectedLang = lang;
      } else if (msg.event === 'session.end') {
        succeed();
      } else if (msg.event === 'error' && msg.is_fatal) {
        fail('Speech-to-text failed.');
      }
    });

    ws.on('error', () => fail('Speech-to-text failed.'));
    ws.on('close', (code) => {
      if (settled) return;
      if (code === 1000 && finalSegments.length > 0) succeed();
      else fail('Speech-to-text failed.');
    });
  });
}
