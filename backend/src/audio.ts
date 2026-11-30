import { AudioValidationError } from './errors';

export const TARGET_SAMPLE_RATE = 16000;
export const TARGET_CHANNELS = 1;
export const TARGET_BITS_PER_SAMPLE = 16;
export const BYTES_PER_SECOND =
  TARGET_SAMPLE_RATE * TARGET_CHANNELS * (TARGET_BITS_PER_SAMPLE / 8);

export const MIN_DURATION_SECONDS = 0.2;
// NOT Sarvam Dictate; speech length not capped at 60s processing budget.
// Generous safety cap on a single upload (10 minutes); size limit separate.
export const MAX_DURATION_SECONDS = 600;
export const MAX_UPLOAD_BYTES = Math.ceil(BYTES_PER_SECOND * MAX_DURATION_SECONDS) + 4096;

export interface ParsedWavAudio {
  pcm: Buffer;
  durationSeconds: number;
}

/**
 * Only audio uploads are accepted (non-audio rejected). Processing still
 * requires a valid 16kHz mono 16-bit PCM WAV, which `parseAndValidateWav`
 * enforces; the browser app always sends WAV.
 */
export function isAllowedAudioMimeType(mimeType: string | undefined): boolean {
  if (!mimeType) return false;
  const baseType = mimeType.split(';')[0].trim().toLowerCase();
  return baseType.startsWith('audio/');
}

/**
 * Validates that the uploaded buffer is a 16kHz mono 16-bit PCM WAV file
 * within the allowed recording duration and returns raw linear16 PCM bytes.
 */
export function parseAndValidateWav(buffer: Buffer): ParsedWavAudio {
  if (buffer.length < 44) {
    throw new AudioValidationError('Invalid or empty audio file.');
  }

  if (
    buffer.toString('ascii', 0, 4) !== 'RIFF' ||
    buffer.toString('ascii', 8, 12) !== 'WAVE'
  ) {
    throw new AudioValidationError('Unsupported audio format. Expected WAV.');
  }

  let audioFormat: number | null = null;
  let numChannels: number | null = null;
  let sampleRate: number | null = null;
  let bitsPerSample: number | null = null;
  let pcmData: Buffer | null = null;

  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.toString('ascii', offset, offset + 4);
    const chunkSize = buffer.readUInt32LE(offset + 4);
    const chunkDataStart = offset + 8;
    const chunkDataEnd = chunkDataStart + chunkSize;

    if (chunkDataEnd > buffer.length) {
      throw new AudioValidationError('Corrupted audio file.');
    }

    if (chunkId === 'fmt ') {
      if (chunkSize < 16) {
        throw new AudioValidationError('Invalid audio format header.');
      }
      audioFormat = buffer.readUInt16LE(chunkDataStart);
      numChannels = buffer.readUInt16LE(chunkDataStart + 2);
      sampleRate = buffer.readUInt32LE(chunkDataStart + 4);
      bitsPerSample = buffer.readUInt16LE(chunkDataStart + 14);
    } else if (chunkId === 'data') {
      pcmData = buffer.subarray(chunkDataStart, chunkDataEnd);
      break;
    }

    // RIFF chunks are word-aligned (padded to even byte boundary)
    offset = chunkDataEnd + (chunkSize % 2);
  }

  if (
    audioFormat === null ||
    numChannels === null ||
    sampleRate === null ||
    bitsPerSample === null ||
    pcmData === null
  ) {
    throw new AudioValidationError('Incomplete WAV audio data.');
  }

  if (
    audioFormat !== 1 ||
    numChannels !== TARGET_CHANNELS ||
    sampleRate !== TARGET_SAMPLE_RATE ||
    bitsPerSample !== TARGET_BITS_PER_SAMPLE
  ) {
    throw new AudioValidationError(
      'Audio must be 16kHz mono 16-bit PCM WAV.',
    );
  }

  if (pcmData.length % 2 !== 0) {
    throw new AudioValidationError('Invalid PCM sample alignment.');
  }

  const durationSeconds = pcmData.length / BYTES_PER_SECOND;
  if (durationSeconds < MIN_DURATION_SECONDS) {
    throw new AudioValidationError('Recording is too short.');
  }
  if (durationSeconds > MAX_DURATION_SECONDS) {
    throw new AudioValidationError('Recording is too long.', 400, 'AUDIO_TOO_LONG');
  }

  return { pcm: pcmData, durationSeconds };
}
