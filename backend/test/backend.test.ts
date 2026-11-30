import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { WebSocketServer } from 'ws';
import { parseAndValidateWav } from '../src/audio';
import { getMissingConfig, getRequiredConfig, REQUIRED_ENV_VARS } from '../src/config';
import { ConfigError, StepError } from '../src/errors';
import { checkEnglish, hasTeluguScript, findRomanizedTelugu } from '../src/english';
import { extractPayloadWithGemini } from '../src/geminiExtractor';
import { writeEnglishMessageWithGemini } from '../src/messageWriter';
import { processTranscript } from '../src/pipeline';
import { transcribeWithSarvamRealtime } from '../src/sarvamStt';
import { VoiceMessagePayloadSchema } from '../src/schema';
import { createApp } from '../src/server';

const CONFIG = { sarvamApiKey: 'k1', sarvamSttModel: 'saaras:v4', geminiApiKey: 'k2', llmModel: 'gemini-model' };

function makeWavBuffer(options: {
  sampleRate?: number; channels?: number; bitsPerSample?: number; durationSeconds?: number; audioFormat?: number;
}): Buffer {
  const sampleRate = options.sampleRate ?? 16000;
  const channels = options.channels ?? 1;
  const bitsPerSample = options.bitsPerSample ?? 16;
  const durationSeconds = options.durationSeconds ?? 1;
  const audioFormat = options.audioFormat ?? 1;
  const dataSize = Math.floor(sampleRate * channels * (bitsPerSample / 8) * durationSeconds);
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(audioFormat, 20);
  buffer.writeUInt16LE(channels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * channels * (bitsPerSample / 8), 28);
  buffer.writeUInt16LE(channels * (bitsPerSample / 8), 32);
  buffer.writeUInt16LE(bitsPerSample, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataSize, 40);
  return buffer;
}

function validSamplePayload() {
  return {
    transcript: 'రేపు సాయంత్రం 5 గంటలకు రమేష్ వస్తాడు',
    instruction: { action: 'write message', output_language: 'English', styles: ['respectful'] },
    audience: { type: 'customer', name: 'Ramesh' },
    message: {
      meaning_en: 'Ramesh will come tomorrow at 5 PM.',
      is_negative: false,
      facts: { people: ['Ramesh'], money: [], dates_times: ['tomorrow at 5 PM'], places: [], other: [] },
    },
  };
}

test('config: required vars incl SARVAM_STT_MODEL, no guessed defaults', () => {
  assert.deepEqual([...REQUIRED_ENV_VARS].sort(), ['GEMINI_API_KEY', 'LLM_MODEL', 'SARVAM_API_KEY', 'SARVAM_STT_MODEL']);
  const snapshot: Record<string, string | undefined> = {};
  for (const key of REQUIRED_ENV_VARS) { snapshot[key] = process.env[key]; delete process.env[key]; }
  try {
    assert.deepEqual(getMissingConfig(), [...REQUIRED_ENV_VARS]);
    assert.throws(() => getRequiredConfig(), (err: unknown) =>
      err instanceof ConfigError && err.message === 'key not set. Set environment keys to process voice messages.' && err.missingVars.includes('SARVAM_API_KEY'));
    process.env.SARVAM_API_KEY = 's'; process.env.SARVAM_STT_MODEL = 'saaras:v4';
    process.env.GEMINI_API_KEY = 'g'; process.env.LLM_MODEL = 'gemini-test';
    assert.deepEqual(getMissingConfig(), []);
    assert.deepEqual(getRequiredConfig(), { sarvamApiKey: 's', sarvamSttModel: 'saaras:v4', geminiApiKey: 'g', llmModel: 'gemini-test' });
  } finally {
    for (const key of REQUIRED_ENV_VARS) { if (snapshot[key] === undefined) delete process.env[key]; else process.env[key] = snapshot[key]; }
  }
});

test('parseAndValidateWav accepts 16kHz mono 16-bit PCM; rejects invalid', () => {
  const parsed = parseAndValidateWav(makeWavBuffer({ durationSeconds: 2 }));
  assert.equal(parsed.durationSeconds, 2); assert.equal(parsed.pcm.length, 64000);
  assert.throws(() => parseAndValidateWav(Buffer.from('not-a-wav-file')));
  assert.throws(() => parseAndValidateWav(makeWavBuffer({ sampleRate: 44100 })));
  assert.throws(() => parseAndValidateWav(makeWavBuffer({ channels: 2 })));
  assert.throws(() => parseAndValidateWav(makeWavBuffer({ durationSeconds: 0.1 })));
});

test('VoiceMessagePayloadSchema: styles array + polite + facts.other; rejects old style; no needs_clarification', () => {
  const valid = validSamplePayload();
  assert.equal(VoiceMessagePayloadSchema.safeParse(valid).success, true);
  const multi = { ...valid, instruction: { ...valid.instruction, styles: ['respectful', 'professional', 'polite'] } };
  assert.equal(VoiceMessagePayloadSchema.safeParse(multi).success, true);
  const empty = { ...valid, instruction: { ...valid.instruction, styles: [] } };
  assert.equal(VoiceMessagePayloadSchema.safeParse(empty).success, true);
  const other = { ...valid, message: { ...valid.message, facts: { ...valid.message.facts, other: ['last payment'] } } };
  assert.equal(VoiceMessagePayloadSchema.safeParse(other).success, true);
  const oldStyle = { ...valid, instruction: { action: 'x', output_language: 'English', style: null } };
  assert.equal(VoiceMessagePayloadSchema.safeParse(oldStyle).success, false);
  const badStyle = { ...valid, instruction: { ...valid.instruction, styles: ['angry'] } };
  assert.equal(VoiceMessagePayloadSchema.safeParse(badStyle).success, false);
  assert.equal(VoiceMessagePayloadSchema.safeParse({ ...valid, extra: true }).success, false);
  // clarification field removed
  assert.equal(VoiceMessagePayloadSchema.safeParse({ ...valid, needs_clarification: [] }).success, false);
});

test('extractPayloadWithGemini retries once on invalid output then fails cleanly', async () => {
  const originalFetch = globalThis.fetch;
  try {
    let calls = 0;
    globalThis.fetch = (async () => { calls += 1; const text = calls === 1 ? '{"bad": true}' : JSON.stringify(validSamplePayload());
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } }); }) as typeof fetch;
    const result = await extractPayloadWithGemini('original transcript', CONFIG);
    assert.equal(calls, 2); assert.equal(result.transcript, 'original transcript'); assert.equal(result.instruction.styles[0], 'respectful');
    let failingCalls = 0;
    globalThis.fetch = (async () => { failingCalls += 1; return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"bad": true}' }] } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } }); }) as typeof fetch;
    await assert.rejects(() => extractPayloadWithGemini('test', CONFIG), (e: unknown) => e instanceof StepError && e.step === 'payload extraction');
    assert.equal(failingCalls, 2);
  } finally { globalThis.fetch = originalFetch; }
});

test('checkEnglish code check: no Telugu script + no romanized Telugu; editable list', () => {
  assert.equal(hasTeluguScript('రేపు'), true); assert.equal(hasTeluguScript('లేదు'), true);
  assert.equal(hasTeluguScript('tomorrow'), false); assert.equal(hasTeluguScript('\u0C00'), true); assert.equal(hasTeluguScript('\u0C7F'), true);
  assert.equal(checkEnglish('The shop will be open tomorrow.').ok, true);
  assert.equal(checkEnglish('రేపు shop open').ok, false); assert.equal(checkEnglish('repu shop open').ok, false); assert.equal(checkEnglish('ledu, I cannot').ok, false);
  assert.ok(findRomanizedTelugu('nenu ledu').length >= 1); assert.equal(checkEnglish('').ok, false); assert.equal(checkEnglish('x'.repeat(5000)).ok, false);
});

test('messageWriter: payload-only, styles+audience, no instruction, retry once, rejects Telugu', async () => {
  const originalFetch = globalThis.fetch;
  try {
    let captured: any = null; let calls = 0;
    globalThis.fetch = (async (_u: any, init: any) => { calls += 1; captured = JSON.parse(init.body); return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Dear Ramesh, it will be ready tomorrow.' }] } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } }); }) as typeof fetch;
    const valid = validSamplePayload();
    const msg = await writeEnglishMessageWithGemini(valid as any, CONFIG);
    assert.equal(msg, 'Dear Ramesh, it will be ready tomorrow.'); assert.equal(calls, 1);
    const sent = JSON.stringify(captured.contents); assert.ok(!sent.includes(valid.transcript)); assert.ok(sent.includes('respectful'));
    let f = 0;
    globalThis.fetch = (async () => { f += 1; return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '  ' }] } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } }); }) as typeof fetch;
    await assert.rejects(() => writeEnglishMessageWithGemini(valid as any, CONFIG), (e: any) => e.name === 'StepError' && e.step === 'message writing'); assert.equal(f, 2);
    let t = 0;
    globalThis.fetch = (async () => { t += 1; return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'రేపు వస్తాడు' }] } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } }); }) as typeof fetch;
    await assert.rejects(() => writeEnglishMessageWithGemini(valid as any, CONFIG), (e: any) => e.step === 'message writing'); assert.equal(t, 2);
  } finally { globalThis.fetch = originalFetch; }
});

test('processTranscript produces payload + English message', async () => {
  const originalFetch = globalThis.fetch;
  try {
    let calls = 0;
    globalThis.fetch = (async () => { calls += 1; if (calls === 1) return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(validSamplePayload()) }] } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } }); return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Ramesh will come tomorrow at 5 PM.' }] } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } }); }) as typeof fetch;
    const r = await processTranscript('రేపు...', CONFIG);
    assert.equal(r.message, 'Ramesh will come tomorrow at 5 PM.'); assert.ok(r.payload.transcript.length > 0);
  } finally { globalThis.fetch = originalFetch; }
});

test('server starts without keys, key-not-set, no wildcard CORS, dev tools gated', async () => {
  const snapKeys: Record<string, string | undefined> = {};
  for (const k of REQUIRED_ENV_VARS) { snapKeys[k] = process.env[k]; delete process.env[k]; }
  const snapDev = process.env.ENABLE_DEV_TOOLS;
  try {
    const app = createApp(); const server = http.createServer(app);
    await new Promise<void>((r) => server.listen(0, r));
    const addr = server.address(); assert(addr && typeof addr === 'object');
    const base = `http://127.0.0.1:${addr.port}`;
    const health = await (await fetch(`${base}/api/health`)).json() as any;
    assert.equal(health.ok, true); assert.equal(health.keyConfigured, false); assert.deepEqual([...health.missingConfig].sort(), [...REQUIRED_ENV_VARS].sort());
    const blocked = await fetch(`${base}/api/health`, { headers: { Origin: 'https://evil.example' } }); assert.equal(blocked.status, 403);
    const post = await fetch(`${base}/api/voice-message`, { method: 'POST' }); assert.equal(post.status, 503);
    const pj = await post.json() as any; assert.equal(pj.code, 'CONFIG_NOT_SET'); assert.equal(pj.error, 'key not set. Set environment keys to process voice messages.'); assert.notEqual(post.headers.get('access-control-allow-origin'), '*');
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));

    delete process.env.ENABLE_DEV_TOOLS;
    const app2 = createApp(); const server2 = http.createServer(app2);
    await new Promise<void>((r) => server2.listen(0, r));
    const addr2 = server2.address(); assert(addr2 && typeof addr2 === 'object');
    const res = await fetch(`http://127.0.0.1:${addr2.port}/api/dev/transcript`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ transcript: 'x' }) });
    assert.equal(res.status, 404);
    await new Promise<void>((resolve, reject) => server2.close((e) => (e ? reject(e) : resolve())));
  } finally {
    for (const k of REQUIRED_ENV_VARS) { if (snapKeys[k] === undefined) delete process.env[k]; else process.env[k] = snapKeys[k]; }
    if (snapDev === undefined) delete process.env.ENABLE_DEV_TOOLS; else process.env.ENABLE_DEV_TOOLS = snapDev;
  }
});

test('transcribeWithSarvamRealtime: saaras model, codemix transcribe, raw transcript', async () => {
  const wss = new WebSocketServer({ port: 0 });
  await new Promise<void>((resolve) => wss.once('listening', resolve));
  const address = wss.address(); assert(address && typeof address === 'object');
  const wsUrl = `ws://127.0.0.1:${address.port}/speech-to-text-realtime/ws`;
  let capturedUrl = ''; let capturedApiKey: string | string[] | undefined; const receivedEvents: string[] = [];
  wss.on('connection', (socket, req) => {
    capturedUrl = req.url ?? ''; capturedApiKey = req.headers['api-subscription-key'];
    socket.send(JSON.stringify({ event: 'session.begin', request_id: 'req-1' }));
    socket.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8')) as { event: string }; receivedEvents.push(msg.event);
      if (msg.event === 'end') { socket.send(JSON.stringify({ event: 'transcript.final', utterance_idx: 0, text: 'రేపు shop open ఉంటుంది' })); socket.send(JSON.stringify({ event: 'session.end', request_id: 'req-1' })); }
    });
  });
  try {
    const transcript = await transcribeWithSarvamRealtime(Buffer.alloc(16000), CONFIG, wsUrl);
    assert.equal(transcript, 'రేపు shop open ఉంటుంది'); assert.equal(capturedApiKey, 'k1');
    const parsedUrl = new URL(`http://localhost${capturedUrl}`);
    assert.equal(parsedUrl.searchParams.get('language_code'), 'auto'); assert.equal(parsedUrl.searchParams.get('model'), 'saaras:v4'); assert.equal(parsedUrl.searchParams.get('mode'), 'codemix');
    assert.equal(parsedUrl.searchParams.get('encoding'), 'linear16'); assert.equal(parsedUrl.searchParams.get('sample_rate'), '16000');
    assert.equal(receivedEvents[0], 'speech_start'); assert.equal(receivedEvents.includes('audio_input'), true); assert.equal(receivedEvents[receivedEvents.length - 2], 'speech_end'); assert.equal(receivedEvents[receivedEvents.length - 1], 'end');
  } finally { await new Promise<void>((resolve) => wss.close(() => resolve())); }
});
