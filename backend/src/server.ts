import express, { Request, Response } from 'express';
import path from 'path';

const app = express();
app.use(express.json());

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true, keyConfigured: Boolean(process.env.SARVAM_API_KEY) });
});

const publicDir = path.join(__dirname, '..', 'public');
app.use(express.static(publicDir));
app.use((_req: Request, res: Response) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log(`Listening on ${port}`));