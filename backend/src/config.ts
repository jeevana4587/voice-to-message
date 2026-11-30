import { ConfigError } from './errors';

// Feature 1 + Feature 2. Sarvam speech-to-text (NOT Dictate): Saaras V4.
// Required keys: SARVAM_API_KEY, SARVAM_STT_MODEL, GEMINI_API_KEY, LLM_MODEL.
export const REQUIRED_ENV_VARS = [
  'SARVAM_API_KEY',
  'SARVAM_STT_MODEL',
  'GEMINI_API_KEY',
  'LLM_MODEL',
] as const;

export type RequiredEnvVar = (typeof REQUIRED_ENV_VARS)[number];

export interface AppConfig {
  sarvamApiKey: string;
  sarvamSttModel: string; // e.g. saaras:v4; from SARVAM_STT_MODEL; no guessing
  geminiApiKey: string;
  llmModel: string;
}

function readTrimmedEnv(name: string): string | null {
  const value = process.env[name];
  if (typeof value !== 'string') return null;
  let trimmed = value.trim();
  trimmed = trimmed.replace(/^\uFEFF/, '');
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  return trimmed.length > 0 ? trimmed : null;
}

export function getMissingConfig(): RequiredEnvVar[] {
  return REQUIRED_ENV_VARS.filter((name) => readTrimmedEnv(name) === null);
}

export function getRequiredConfig(): AppConfig {
  const missing = getMissingConfig();
  if (missing.length > 0) {
    throw new ConfigError(missing);
  }

  return {
    sarvamApiKey: readTrimmedEnv('SARVAM_API_KEY')!,
    sarvamSttModel: readTrimmedEnv('SARVAM_STT_MODEL')!,
    geminiApiKey: readTrimmedEnv('GEMINI_API_KEY')!,
    llmModel: readTrimmedEnv('LLM_MODEL')!,
  };
}

/** Feature 3 (Telugu read-back) TTS config. NOT required to start; no guessed defaults. */
export interface TtsConfig {
  sarvamTtsModel: string;
  sarvamTtsSpeaker: string;
}

/** Returns missing TTS var names (clear message naming which; app still starts). */
export function getMissingTtsConfig(): string[] {
  const missing: string[] = [];
  if (readTrimmedEnv('SARVAM_TTS_MODEL') === null) missing.push('SARVAM_TTS_MODEL');
  if (readTrimmedEnv('SARVAM_TTS_SPEAKER') === null) missing.push('SARVAM_TTS_SPEAKER');
  return missing;
}

export function getTtsConfig(sarvamApiKey: string): AppConfig & TtsConfig {
  const missing = getMissingTtsConfig();
  if (missing.length > 0) {
    throw new ConfigError(missing); // names which; never key values
  }
  return {
    sarvamApiKey,
    sarvamSttModel: readTrimmedEnv('SARVAM_STT_MODEL') ?? '',
    geminiApiKey: readTrimmedEnv('GEMINI_API_KEY') ?? '',
    llmModel: readTrimmedEnv('LLM_MODEL') ?? '',
    sarvamTtsModel: readTrimmedEnv('SARVAM_TTS_MODEL')!,
    sarvamTtsSpeaker: readTrimmedEnv('SARVAM_TTS_SPEAKER')!,
  };
}

function readIntEnv(name: string, fallback: number): number {
  const raw = readTrimmedEnv(name);
  if (raw === null) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/** Rate limits (server-side, in-memory; no message content stored). */
export const READBACK_MAX_PER_HOUR_PER_IP = readIntEnv('READBACK_MAX_PER_HOUR_PER_IP', 5);
export const READBACK_MAX_PER_DAY = readIntEnv('READBACK_MAX_PER_DAY', 100);
export function getReadbackLimits(): { maxPerHourPerIp: number; maxPerDay: number } {
  return {
    maxPerHourPerIp: readIntEnv('READBACK_MAX_PER_HOUR_PER_IP', 5),
    maxPerDay: readIntEnv('READBACK_MAX_PER_DAY', 100),
  };
}

/** Developer tools (dev-only transcript box + route) require ENABLE_DEV_TOOLS=true. */
export function isDevToolsEnabled(): boolean {
  return (process.env.ENABLE_DEV_TOOLS ?? '').trim().toLowerCase() === 'true';
}

export function getAllowedOrigins(): Set<string> {
  const raw = process.env.ALLOWED_ORIGIN ?? '';
  const origins = raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0 && item !== '*');
  return new Set(origins);
}
