import assert from 'node:assert/strict';
import test from 'node:test';
import { llmGenerate, getOpenRouterConfig, FALLBACK_STATUSES, ProviderUnavailableError } from '../src/llm';

const req = { system: 'SYS', user: 'USER', geminiModel: 'gemini-model', temperature: 0.2, mimeType: 'application/json', jsonSchema: { type: 'object' } };

test('FALLBACK_STATUSES includes 429/502/503/504', () => {
  assert.ok(FALLBACK_STATUSES.has(429)); assert.ok(FALLBACK_STATUSES.has(502)); assert.ok(FALLBACK_STATUSES.has(503)); assert.ok(FALLBACK_STATUSES.has(504));
  assert.ok(!FALLBACK_STATUSES.has(400)); assert.ok(!FALLBACK_STATUSES.has(422));
});

test('getOpenRouterConfig reads env; no hard-coded; null if unset', () => {
  const k = process.env.OPENROUTER_API_KEY, m = process.env.OPENROUTER_MODEL;
  try {
    delete process.env.OPENROUTER_API_KEY; delete process.env.OPENROUTER_MODEL; assert.equal(getOpenRouterConfig(), null);
    process.env.OPENROUTER_API_KEY = 'or-key'; process.env.OPENROUTER_MODEL = 'or-model';
    assert.deepEqual(getOpenRouterConfig(), { apiKey: 'or-key', model: 'or-model' });
  } finally { if (k === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = k; if (m === undefined) delete process.env.OPENROUTER_MODEL; else process.env.OPENROUTER_MODEL = m; }
});

test('Gemini success -> Gemini; no OpenRouter call', async () => {
  const orig = globalThis.fetch; const k = process.env.OPENROUTER_API_KEY, m = process.env.OPENROUTER_MODEL;
  try {
    process.env.OPENROUTER_API_KEY = 'or-key'; process.env.OPENROUTER_MODEL = 'or-model';
    let calls = 0; const urls: string[] = [];
    globalThis.fetch = (async (u: any) => { calls += 1; urls.push(String(u)); return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }), { status: 200 }); }) as typeof fetch;
    const r = await llmGenerate(req, 'gem-key');
    assert.equal(r.provider, 'Gemini'); assert.equal(r.rawText, 'ok'); assert.equal(calls, 1); assert.ok(urls[0].includes('gemini-model'));
  } finally { globalThis.fetch = orig; if (k === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = k; if (m === undefined) delete process.env.OPENROUTER_MODEL; else process.env.OPENROUTER_MODEL = m; }
});

test('Gemini 503 -> same request on OpenRouter; same output; provider=OpenRouter', async () => {
  const orig = globalThis.fetch; const k = process.env.OPENROUTER_API_KEY, m = process.env.OPENROUTER_MODEL;
  try {
    process.env.OPENROUTER_API_KEY = 'or-key'; process.env.OPENROUTER_MODEL = 'or-model';
    const bodies: any[] = []; const urls: string[] = []; let calls = 0;
    globalThis.fetch = (async (u: any, init: any) => {
      calls += 1; urls.push(String(u)); bodies.push(JSON.parse(init.body));
      if (String(u).includes('googleapis')) return new Response('err', { status: 503 });
      // OpenRouter
      return new Response(JSON.stringify({ choices: [{ message: { content: 'fallback-text' } }] }), { status: 200 });
    }) as typeof fetch;
    const r = await llmGenerate(req, 'gem-key');
    assert.equal(r.provider, 'OpenRouter'); assert.equal(r.rawText, 'fallback-text'); assert.equal(calls, 2);
    assert.ok(urls[1] === 'https://openrouter.ai/api/v1/chat/completions');
    // SAME system + user + schema preserved
    const or = bodies[1];
    assert.equal(or.messages[0].role, 'system'); assert.equal(or.messages[0].content, 'SYS');
    assert.equal(or.messages[1].role, 'user'); assert.equal(or.messages[1].content, 'USER');
    assert.equal(or.model, 'or-model');
    assert.equal(or.response_format.type, 'json_schema'); assert.ok(or.response_format.json_schema.schema);
    // no keys in body
    assert.ok(!JSON.stringify(or).includes('gem-key')); assert.ok(!JSON.stringify(or).includes('or-key'));
  } finally { globalThis.fetch = orig; if (k === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = k; if (m === undefined) delete process.env.OPENROUTER_MODEL; else process.env.OPENROUTER_MODEL = m; }
});

test('Gemini 429 -> fallback; ordinary 400 -> no fallback', async () => {
  const orig = globalThis.fetch; const k = process.env.OPENROUTER_API_KEY, m = process.env.OPENROUTER_MODEL;
  try {
    process.env.OPENROUTER_API_KEY = 'or-key'; process.env.OPENROUTER_MODEL = 'or-model';
    let calls = 0;
    globalThis.fetch = (async (u: any) => { calls += 1; if (String(u).includes('googleapis')) return new Response('x', { status: 429 }); return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), { status: 200 }); }) as typeof fetch;
    await llmGenerate(req, 'gem'); assert.equal(calls, 2);

    // ordinary validation 400 -> NOT fallback
    calls = 0;
    globalThis.fetch = (async () => { calls += 1; return new Response('bad', { status: 400 }); }) as typeof fetch;
    await assert.rejects(() => llmGenerate(req, 'gem')); assert.equal(calls, 1);
  } finally { globalThis.fetch = orig; if (k === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = k; if (m === undefined) delete process.env.OPENROUTER_MODEL; else process.env.OPENROUTER_MODEL = m; }
});

test('both providers fail -> ProviderUnavailableError (no crash); no fallback when OpenRouter unset', async () => {
  const orig = globalThis.fetch; const k = process.env.OPENROUTER_API_KEY, m = process.env.OPENROUTER_MODEL;
  try {
    process.env.OPENROUTER_API_KEY = 'or-key'; process.env.OPENROUTER_MODEL = 'or-model';
    globalThis.fetch = (async () => new Response('x', { status: 503 })) as typeof fetch;
    await assert.rejects(() => llmGenerate(req, 'gem'), (e: any) => e instanceof ProviderUnavailableError);

    // OpenRouter not configured
    delete process.env.OPENROUTER_API_KEY; delete process.env.OPENROUTER_MODEL;
    await assert.rejects(() => llmGenerate(req, 'gem'), (e: any) => e instanceof ProviderUnavailableError);
  } finally { globalThis.fetch = orig; if (k === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = k; if (m === undefined) delete process.env.OPENROUTER_MODEL; else process.env.OPENROUTER_MODEL = m; }
});
