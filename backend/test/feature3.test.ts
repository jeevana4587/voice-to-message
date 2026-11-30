import assert from 'node:assert/strict';
import test from 'node:test';
import { checkTeluguReadback, hasTeluguScript, numbersPreserved } from '../src/teluguCheck';

test('checkTeluguReadback: Telugu script + plain + <500 + numbers preserved', () => {
  assert.equal(hasTeluguScript('రేపు shop open ఉంటుంది'), true);
  assert.equal(checkTeluguReadback('shop open tomorrow at 5', 'రేపు 5 గంటలకు shop open ఉంటుంది. ఉంచాలా?').ok, true);
  assert.equal(checkTeluguReadback('x', 'repu shop open').ok, false); // no Telugu script
  assert.equal(checkTeluguReadback('x', 'వివరాలు https://x.com ఉంటాయి').ok, false); // URL
  assert.equal(checkTeluguReadback('x', 'హాయ్ <b>x</b>').ok, false); // HTML
  assert.equal(checkTeluguReadback('x', 'హాయ్ **ముఖ్యము**').ok, false); // markdown
  assert.equal(checkTeluguReadback('x', 'అ'.repeat(500)).ok, false); // >=500
  assert.equal(numbersPreserved('Ramesh paid 500 tomorrow at 5', 'రమేష్ 500 ఇచ్చాడు రేపు 5 గంటలకు'), true);
  assert.equal(checkTeluguReadback('paid 500', 'ఇచ్చాడు').ok, false); // missing 500
  assert.equal(numbersPreserved('at 5:00, amount 1,25,000', '5:00 వద్ద 1,25,000'), true);
  assert.equal(numbersPreserved('tomorrow', 'రేపు'), true); // no digits -> nothing to preserve
});

test('writeTeluguReadback: English-only, everyday Telugu, key facts first, digits kept, retry once', async () => {
  const { writeTeluguReadback } = await import('../src/readback');
  const originalFetch = globalThis.fetch;
  const config = { sarvamApiKey: 'k1', sarvamSttModel: 'm', geminiApiKey: 'k2', llmModel: 'gemini-model' };
  try {
    let captured: any = null; let calls = 0;
    globalThis.fetch = (async (_u: any, init: any) => { calls += 1; captured = JSON.parse(init.body); return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'రమేష్ రేపు 5 గంటలకు shop open ఉంటాడు.' }] } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } }); }) as typeof fetch;
    const telugu = await writeTeluguReadback('Ramesh will be at shop at 5 tomorrow.', config as any);
    assert.ok(telugu.includes('రమేష్') && telugu.includes('5') && telugu.trim().endsWith('ఉంటాడు.'));
    assert.equal(calls, 1);
    const sent = JSON.stringify(captured.contents);
    assert.ok(sent.includes('Ramesh')); // English-only input
    assert.ok(JSON.stringify(captured.systemInstruction).includes('key facts')); // key facts first

    let t = 0;
    globalThis.fetch = (async () => { t += 1; return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'repu shop open' }] } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } }); }) as typeof fetch;
    await assert.rejects(() => writeTeluguReadback('shop open tomorrow', config as any), (e: any) => e.step === 'message writing');
    assert.equal(t, 2); // retry once
  } finally { globalThis.fetch = originalFetch; }
});

test('synthesizeTelugu: POST /text-to-speech te-IN, model+speaker, base64 WAV, no cache, 429 friendly', async () => {
  const { synthesizeTelugu } = await import('../src/sarvamTts');
  const originalFetch = globalThis.fetch;
  try {
    let captured: any = null; let headers: any = null; let url = '';
    globalThis.fetch = (async (u: any, init: any) => { url = u; headers = init.headers; captured = JSON.parse(init.body); return new Response(JSON.stringify({ audios: ['QUJD'] }), { status: 200, headers: { 'Content-Type': 'application/json' } }); }) as typeof fetch;
    const res = await synthesizeTelugu('హాయ్', { sarvamApiKey: 'secret', sarvamSttModel: 'm', geminiApiKey: 'g', llmModel: 'l', sarvamTtsModel: 'tts-model', sarvamTtsSpeaker: 'speaker-x' } as any);
    assert.equal(url, 'https://api.sarvam.ai/text-to-speech');
    assert.equal(headers['api-subscription-key'], 'secret');
    assert.equal(captured.language_code, 'te-IN');
    assert.equal(captured.model, 'tts-model'); assert.equal(captured.speaker, 'speaker-x');
    assert.equal(captured.enable_cached_responses, false);
    assert.equal(res.base64, 'QUJD'); assert.equal(res.mimeType, 'audio/wav');

    globalThis.fetch = (async () => new Response(JSON.stringify({ error: {} }), { status: 429 })) as typeof fetch;
    await assert.rejects(() => synthesizeTelugu('x', { sarvamApiKey: 's', sarvamSttModel: 'm', geminiApiKey: 'g', llmModel: 'l', sarvamTtsModel: 'm', sarvamTtsSpeaker: 's' } as any), (e: any) => e.message === 'try again in a minute');
  } finally { globalThis.fetch = originalFetch; }
});

test('readback rate limiter: per-IP hourly + global daily', async () => {
  const { checkAndConsume, _resetLimiter } = await import('../src/readbackLimiter');
  _resetLimiter();
  const limits = { maxPerHourPerIp: 2, maxPerDay: 100 };
  assert.equal(checkAndConsume('ip1', limits, 1000).allowed, true);
  assert.equal(checkAndConsume('ip1', limits, 2000).allowed, true);
  assert.equal(checkAndConsume('ip1', limits, 3000).allowed, false);
  assert.equal(checkAndConsume('ip2', limits, 4000).allowed, true);
  assert.equal(checkAndConsume('ip1', limits, 1000 + 3_600_001).allowed, true);
  _resetLimiter();
});
