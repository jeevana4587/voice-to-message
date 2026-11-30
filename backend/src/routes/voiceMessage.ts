import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import {
  isAllowedAudioMimeType,
  MAX_UPLOAD_BYTES,
  parseAndValidateWav,
} from '../audio';
import { getRequiredConfig } from '../config';
import { AudioValidationError, ConfigError, StepError } from '../errors';
import { processTranscript, type VoiceMessageResult } from '../pipeline';
import { transcribeWithSarvamRealtime } from '../sarvamStt';

/**
 * Total processing budget AFTER Confirm (frontend + backend, including
 * speech-to-text + both Gemini steps). NOT a limit on speaking time.
 */
export const PROCESSING_TIMEOUT_MS = 60_000;

const upload = multer({
  storage: multer.memoryStorage(), // audio in memory only; never written to disk
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 2 },
  fileFilter: (_req, file, callback) => {
    if (!isAllowedAudioMimeType(file.mimetype)) {
      callback(new AudioValidationError('Only audio files are accepted.'));
      return;
    }
    callback(null, true);
  },
});

function handleUpload(req: Request, res: Response, next: NextFunction): void {
  upload.single('audio')(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'Audio file exceeds maximum size limit.' });
        return;
      }
      res.status(400).json({ error: 'Invalid audio upload.' });
      return;
    }
    if (err instanceof AudioValidationError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(400).json({ error: 'Invalid audio upload.' });
  });
}

function sendConfigError(res: Response, err: ConfigError): void {
  res.status(503).json({
    error: err.message,
    code: 'CONFIG_NOT_SET',
    missingConfig: err.missingVars, // names only, never key values
  });
}

function withTimeout<T>(promise: Promise<T>, ms: number, controller: AbortController): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      controller.abort();
      reject(new StepError('message writing', 'Processing took too long.', 504));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export function handleStepError(res: Response, err: unknown): void {
  if (err instanceof ConfigError) {
    sendConfigError(res, err);
    return;
  }
  if (err instanceof AudioValidationError) {
    res.status(err.statusCode).json({ error: err.message, step: 'speech-to-text' });
    return;
  }
  if (err instanceof StepError) {
    res.status(err.statusCode).json({ step: err.step, error: err.message });
    return;
  }
  res.status(500).json({ error: 'Processing failed.' });
}

export const voiceMessageRouter = Router();

voiceMessageRouter.post(
  '/voice-message',
  (req: Request, res: Response, next: NextFunction) => {
    try {
      getRequiredConfig(); // fail fast with clear 'key not set'
      next();
    } catch (err) {
      if (err instanceof ConfigError) {
        sendConfigError(res, err);
        return;
      }
      next(err);
    }
  },
  handleUpload,
  async (req: Request, res: Response) => {
    const controller = new AbortController();
    try {
      const config = getRequiredConfig();


      if (!req.file || !req.file.buffer) {
        throw new AudioValidationError('Audio file is required.');
      }

      // validate WAV; audio not stored on disk
      const { pcm } = parseAndValidateWav(req.file.buffer);

      const result: VoiceMessageResult = await withTimeout(
        (async () => {
          // Sarvam speech-to-text (Saaras V4; NOT Dictate). Raw Telugu transcript.
          const transcript = await transcribeWithSarvamRealtime(pcm, config, undefined, {
            signal: controller.signal,
          });

          // Gemini payload from raw transcript; then English message-writer.
          return processTranscript(transcript, config, { signal: controller.signal });
        })(),
        PROCESSING_TIMEOUT_MS,
        controller,
      );

      res.json(result);
    } catch (err) {
      handleStepError(res, err);
    } finally {
      controller.abort();
    }
  },
);
