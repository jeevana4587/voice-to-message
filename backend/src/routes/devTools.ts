import { Router, type Request, type Response } from 'express';
import { getRequiredConfig } from '../config';
import { ConfigError, StepError } from '../errors';
import { processTranscript } from '../pipeline';
import { handleStepError, PROCESSING_TIMEOUT_MS } from './voiceMessage';


const MAX_TRANSCRIPT_LENGTH = 20_000;

export const devToolsRouter = Router();

devToolsRouter.post('/dev/transcript', async (req: Request, res: Response) => {
  const controller = new AbortController();
  try {
    const config = getRequiredConfig();

    const body = (req.body ?? {}) as { transcript?: unknown };
    const transcript = typeof body.transcript === 'string' ? body.transcript.trim() : '';

    if (transcript.length === 0) {
      res.status(400).json({ error: 'A non-empty transcript is required.' });
      return;
    }
    if (transcript.length > MAX_TRANSCRIPT_LENGTH) {
      res.status(400).json({ error: 'Transcript is too long.' });
      return;
    }

    // Same 60s processing budget; same steps 1-2 as recording.
    const timer = setTimeout(() => controller.abort(), PROCESSING_TIMEOUT_MS);
    try {
      // No recording/audio; runs payload + Gemini English writer.
      const result = await processTranscript(transcript, config, {
        signal: controller.signal,
      });
      res.json(result);
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    if (err instanceof ConfigError) {
      handleStepError(res, err);
      return;
    }
    if (err instanceof StepError) {
      handleStepError(res, err);
      return;
    }
    handleStepError(res, err);
  } finally {
    controller.abort();
  }
});

