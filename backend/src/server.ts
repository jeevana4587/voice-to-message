import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'path';
import { loadEnv } from './loadEnv';
import { getAllowedOrigins, getMissingConfig, isDevToolsEnabled } from './config';
import { voiceMessageRouter } from './routes/voiceMessage';
import { readbackRouter } from './routes/readback';

import { devToolsRouter } from './routes/devTools';

loadEnv();

function normalizeOrigin(origin: string): string {
  return origin.replace(/\/+$/, '');
}

// Localhost dev origins (any port) are allowed so a Vite dev server can proxy.
// This is NOT a wildcard '*': only loopback hosts, never arbitrary origins.
const LOCALHOST_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;

export function createApp() {
  const app = express();
  const allowedOrigins = getAllowedOrigins();

  app.disable('x-powered-by');

  // Standard security headers (no wildcard CORS; no key/message exposure).
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('X-XSS-Protection', '0');
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
    );
    next();
  });

  app.use(express.json({ limit: '32kb' }));

  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const originHeader = req.headers.origin;
    const origin = typeof originHeader === 'string' ? originHeader : undefined;

    if (origin && origin !== 'null') {
      const host = req.get('host');
      const normalized = normalizeOrigin(origin);
      // Same-origin requests (frontend served by this backend) are always allowed.
      const isSameOrigin =
        !!host &&
        (normalized === `http://${host}` || normalized === `https://${host}`);
      // Explicitly configured cross-origins (never wildcard '*').
      const isExplicitlyAllowed = allowedOrigins.has(normalized);
      // Localhost dev servers (e.g. Vite proxying to this backend).
      const isLocalhostDev = LOCALHOST_ORIGIN.test(normalized);

      if (!isSameOrigin && !isExplicitlyAllowed && !isLocalhostDev) {
        res.status(403).json({ error: 'Origin not allowed.' });
        return;
      }

      if ((isExplicitlyAllowed || isLocalhostDev) && !isSameOrigin) {
        res.setHeader('Access-Control-Allow-Origin', normalized);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      }
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    next();
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    const missingConfig = getMissingConfig();
    res.json({
      ok: true,
      keyConfigured: missingConfig.length === 0,
      missingConfig,
      devToolsEnabled: isDevToolsEnabled(),
    });
  });

  app.use('/api', voiceMessageRouter);

  // Feature 3: Telugu read-back (paid TTS proxy; rate-limited; nothing stored).
  app.use('/api', readbackRouter);


  // Developer tools: mounted ONLY when enabled; otherwise route does not exist.
  if (isDevToolsEnabled()) {
    app.use('/api', devToolsRouter);
  }

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Not found.' });
  });

  const publicDir = path.join(__dirname, '..', 'public');
  app.use(express.static(publicDir));
  app.use((_req: Request, res: Response) => {
    res.sendFile(path.join(publicDir, 'index.html'));
  });

  app.use((_err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;
    res.status(500).json({ error: 'Request failed.' });
  });

  return app;
}

if (require.main === module) {
  const app = createApp();
  const port = Number(process.env.PORT) || 5000;
  app.listen(port, () => console.log(`Listening on ${port}`));
}
