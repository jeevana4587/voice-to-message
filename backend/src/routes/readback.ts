import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { getReadbackLimits, getRequiredConfig, getTtsConfig } from '../config';
import { ConfigError, StepError } from '../errors';
import { writeTeluguReadback } from '../readback';
import { checkAndConsume, clientIp } from '../readbackLimiter';
import { synthesizeTelugu } from '../sarvamTts';
import { MAX_ENGLISH_INPUT_CHARS } from '../teluguCheck';

/** Feature 3: Telugu read-back of the (possibly edited) English message. */

const ReadbackRequestSchema = z
  .object({
    // the final English message ONLY; never transcript/payload; strictly data
    english: z.string().trim().min(1).max(MAX_ENGLISH_INPUT_CHARS),
    // Developer "skip audio": run Step A only; NO Sarvam TTS call.
    skipAudio: z.boolean().optional(),
  })
  .strict(); // reject anything else

export const readbackRouter = Router();

readbackRouter.post('/readback', async (req: Request, res: Response) => {
  try {
    // validate every field type + length; reject unknown fields
    const parsed = ReadbackRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid request.' });
      return;
    }

    // --- server-side rate limiting for the paid TTS proxy (no content stored) ---
    const limits = getReadbackLimits();
    const ip = clientIp(req as unknown as { ip?: string; headers: Record<string, unknown> });
    const decision = checkAndConsume(ip, limits);
    if (!decision.allowed) {
      res.status(429).json({ error: 'try again in a minute' }); // friendly; no internals
      return;
    }

    // base config (keys); TTS model/speaker not guessed; name which if unset
    const base = getRequiredConfig();
    const skipAudio = parsed.data.skipAudio === true;

    // Step A: Gemini Telugu read-back from English ONLY; checks + retry once.
    const telugu = await writeTeluguReadback(parsed.data.english, base);

    // Step B: Sarvam TTS -> base64 WAV (decoded in browser); NOTHING stored.
    // `skipAudio` (dev) -> NO Sarvam TTS call; SARVAM_TTS_MODEL/SPEAKER not needed.
    let audio: { base64: string; mimeType: string } | null = null;
    if (!skipAudio) {
      const tts = getTtsConfig(base.sarvamApiKey);
      audio = await synthesizeTelugu(telugu, tts);
    }

    res.json({
      telugu, // plain text, <500, Telugu script, no markdown/HTML/URLs
      audio: audio ? audio.base64 : null, // base64 WAV for in-memory blob; never logged
      mimeType: audio ? audio.mimeType : null,
    });
  } catch (err) {
    if (err instanceof ConfigError) {
      res.status(503).json({
        error: err.message, // 'key not set. Set environment keys to process voice messages.'
        code: 'CONFIG_NOT_SET',
        missingConfig: err.missingVars, // names only
      });
      return;
    }
    if (err instanceof StepError) {
      const status = err.statusCode === 429 ? 429 : 502;
      const message =
        err.message === 'try again in a minute'
          ? 'try again in a minute'
          : 'Could not create the read-back. Please try again.';
      res.status(status).json({ error: message });
      return;
    }
    res.status(500).json({ error: 'Could not create the read-back. Please try again.' });
  }
});
