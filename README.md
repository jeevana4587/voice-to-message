# Voice-to-Message

Speak in Telugu (with English words mixed in) and get a clear English message,
then hear a Telugu read-back so you can check what the English says.
Built for tutors, shopkeepers, and home-business owners who speak Telugu
comfortably but are not confident writing English. This is a hackathon prototype.

## What it does
1. Record your voice in Telugu.
2. The app transcribes it and separates your instruction (for example
   "write it politely") from the message you want to send.
3. It pulls out the facts you stated: names, amounts, dates, places, and whether
   something is a yes or a no.
4. It writes the English message from those facts only.
5. It reads the message back to you in Telugu. You can replay it.

## Run with Docker (recommended)
You only need Docker Desktop (or Docker Engine with Compose) running.

```
git clone <YOUR-REPO-URL>
cd <YOUR-REPO-FOLDER>
docker compose up --build
```

Open http://localhost:3000.

The app starts without any API keys. Features that need a key show a
"key not set" message. Stop with Ctrl+C, then `docker compose down`.

## Add API keys (optional)
Speech and language features need keys. Copy the example file and fill it in:

```
# macOS / Linux
cp .env.example .env
# Windows (PowerShell)
copy .env.example .env
```

Variables (see `.env.example` for the full list):

| Variable | Purpose |
|---|---|
| `SARVAM_API_KEY` | Sarvam speech-to-text and text-to-speech |
| `GEMINI_API_KEY` | Google Gemini, for facts, the English message, and the read-back text |
| `SARVAM_STT_MODEL` | Speech-to-text model name (from Sarvam's docs) |
| `LLM_MODEL` | Gemini model name |
| `SARVAM_TTS_MODEL` | Text-to-speech model name |
| `SARVAM_TTS_SPEAKER` | A Telugu-capable voice from Sarvam's docs |
| `ENABLE_DEV_TOOLS` | `true` shows a developer box for testing from pasted text (default off) |

Then restart: `docker compose down` and `docker compose up --build`.
Keys are read only by the server and are never sent to the browser.
Never commit your `.env` file.

## Run without Docker (development)
Requires Node.js 22 or newer.

```
# terminal 1: backend
cd backend
npm install
npm run dev

# terminal 2: frontend
cd frontend
npm install
npm run dev
```

Open http://localhost:5173. The frontend forwards `/api` requests to the
backend on port 5000.


## Microphone note
Browsers allow microphone access on `localhost` and on HTTPS pages only. To try
it from a phone, you need an HTTPS link (for example a tunnel or a hosted
deployment); a plain http address on your network will not work.

## Project structure
```
backend/    Node + Express + TypeScript server (speech, language, and voice calls)
frontend/   React + Vite + TypeScript + Tailwind interface
Dockerfile, docker-compose.yml   one-command setup
.env.example                     required settings (no real keys)
```

## Tech
React, Vite, TypeScript, Tailwind, Node, Express. Speech-to-text and Telugu
text-to-speech from Sarvam AI. Language steps from Google Gemini.

## Privacy and limits
- The app does not store audio, transcripts, or messages.
- Audio is sent to Sarvam and text to Google Gemini for processing, so those
  providers' terms apply. Use made-up sentences when testing.
- The read-back endpoint is rate-limited to protect credits.
- This is a prototype. It works inside its own page, not inside WhatsApp or other
  apps, and it supports Telugu only. Automatic checking of the English output is
  not included in this version.

## Troubleshooting
- **"Cannot connect to the Docker daemon":** start Docker Desktop and wait until it says it's running.
- **Port 3000 in use:** change `"3000:3000"` in `docker-compose.yml` to `"3001:3000"` and open port 3001.
- **"Try again in a minute":** a rate limit was reached (this app's or a provider's). Wait and retry.
- **"Key not set":** add the missing key to `.env` and restart.