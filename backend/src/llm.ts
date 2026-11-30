/**
 * Shared LLM service. GEMINI IS PRIMARY.
 * On Gemini availability failure (502/503/504/429/timeout/provider-unavailable)
 * automatically retry the SAME request on OpenRouter.
 *
 * Keys: server-side only; never logged or returned. Models never hard-coded.
 * Preserves system prompt + user prompt + input + expected output format.
 * Fallback output goes through the SAME downstream schema validation.
 */

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';

export const LLM_TIMEOUT_MS = 30_000;

/** HTTP statuses that trigger OpenRouter fallback. NOT ordinary 400/422 validation. */
export const FALLBACK_STATUSES = new Set([429, 500, 502, 503, 504]);

export type LlmProvider = 'Gemini' | 'OpenRouter';

export interface LlmRequest {
  /** system instruction (preserved verbatim for both providers). */
  system: string;
  /** user content (preserved verbatim). */
  user: string;
  /** JSON schema for structured output, or null for plain text. */
  jsonSchema?: object | null;
  /** 'application/json' or 'text/plain'. */
  mimeType?: string;
  temperature?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** model for Gemini; no guessing. */
  geminiModel: string;
}

export interface LlmResult {
  /** raw model text (caller applies existing validation). */
  rawText: string | null;
  provider: LlmProvider;
}

/** Thrown when Gemini itself can't be reached/succeeds-not; triggers fallback. */
export class ProviderUnavailableError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'ProviderUnavailableError';
    this.status = status;
  }
}

function readEnv(name: string): string | null {
  const v = process.env[name];
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t.length > 0 ? t : null;
}

/** OpenRouter fallback config. NOT required to start; no guessed defaults. */
export function getOpenRouterConfig(): { apiKey: string; model: string } | null {
  const apiKey = readEnv('OPENROUTER_API_KEY');
  const model = readEnv('OPENROUTER_MODEL');
  if (!apiKey || !model) return null; // no hard-coded key/model; app still starts
  return { apiKey, model };
}

function logProvider(provider: LlmProvider, note?: string): void {
  // log WHICH provider handled it; NEVER log keys or message content
  console.log(`[llm] provider=${provider}${note ? ' ' + note : ''}`);
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number, signal?: AbortSignal): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  if (signal) { if (signal.aborted) controller.abort(); else signal.addEventListener('abort', onAbort, { once: true }); }
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

/* ---------------- provider: Gemini ---------------- */

async function callGemini(req: LlmRequest, apiKey: string): Promise<string | null> {
  const endpoint = `${GEMINI_API_BASE}/${encodeURIComponent(req.geminiModel)}:generateContent`;
  const generationConfig: Record<string, unknown> = {};
  if (req.mimeType) generationConfig.responseMimeType = req.mimeType;
  if (req.jsonSchema) generationConfig.responseJsonSchema = req.jsonSchema;
  if (req.temperature !== undefined) generationConfig.temperature = req.temperature;

  let response: Response;
  try {
    response = await fetchWithTimeout(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: req.system }] },
        contents: [{ role: 'user', parts: [{ text: req.user }] }],
        generationConfig,
      }),
    }, req.timeoutMs ?? LLM_TIMEOUT_MS, req.signal);
  } catch (err) {
    // timeout / network / provider-unavailable -> fallback
    throw new ProviderUnavailableError('Gemini unavailable', undefined);
  }

  if (!response.ok) {
    if (FALLBACK_STATUSES.has(response.status)) {
      throw new ProviderUnavailableError('Gemini unavailable', response.status); // 429/5xx -> fallback
    }
    // ordinary validation/bad request (400/422/401/403...) -> NOT fallback
    throw new ProviderUnavailableErrorNoFallback(response.status);
  }

  try {
    const body = (await response.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    const raw = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('').trim();
    return raw && raw.length > 0 ? raw : null;
  } catch {
    return null; // invalid output -> NOT provider-unavailable; no fallback
  }
}

/** Non-retryable Gemini error (e.g. 400/422); not a provider-availability issue. */
export class ProviderUnavailableErrorNoFallback extends Error {
  readonly status: number;
  constructor(status: number) {
    super('Gemini request rejected');
    this.name = 'ProviderUnavailableErrorNoFallback';
    this.status = status;
  }
}

/* ---------------- provider: OpenRouter ---------------- */

async function callOpenRouter(req: LlmRequest, apiKey: string, model: string): Promise<string | null> {
  const body: Record<string, unknown> = {
    model,
    messages: [
      { role: 'system', content: req.system }, // preserve system prompt
      { role: 'user', content: req.user }, // preserve user + input data
    ],
  };
  if (req.temperature !== undefined) body.temperature = req.temperature;
  if (req.jsonSchema) {
    body.response_format = {
      type: 'json_schema',
      json_schema: { name: 'response', strict: true, schema: req.jsonSchema },
    };
  } else if (req.mimeType === 'application/json') {
    body.response_format = { type: 'json_object' };
  }

  let response: Response;
  try {
    response = await fetchWithTimeout(OPENROUTER_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`, // server-side only
        'HTTP-Referer': 'https://localhost',
        'X-OpenRouter-Title': 'Voice-to-Message',
      },
      body: JSON.stringify(body),
    }, req.timeoutMs ?? LLM_TIMEOUT_MS, req.signal);
  } catch {
    return null; // both providers failed -> caller returns proper error
  }

  if (!response.ok) return null;

  try {
    const data = (await response.json()) as { choices?: Array<{ message?: { content?: string | null } }> };
    const raw = data.choices?.[0]?.message?.content?.trim();
    return raw && raw.length > 0 ? raw : null;
  } catch {
    return null;
  }
}

/* ---------------- shared entry ---------------- */

/**
 * Try Gemini first (exactly as before). On availability failure, retry SAME
 * request once on OpenRouter. Returns raw text; caller applies existing
 * schema validation + retry-once. `geminiApiKey` server-side.
 */
export async function llmGenerate(req: LlmRequest, geminiApiKey: string): Promise<LlmResult> {
  // 1. Gemini (primary) — unchanged behavior
  try {
    const raw = await callGemini(req, geminiApiKey);
    logProvider('Gemini');
    return { rawText: raw, provider: 'Gemini' };
  } catch (err) {
    if (err instanceof ProviderUnavailableErrorNoFallback) {
      // ordinary validation / bad request: no fallback, propagate
      throw err;
    }
    // availability -> fallback
    const or = getOpenRouterConfig();
    if (!or) {
      throw new ProviderUnavailableError('Gemini unavailable and OpenRouter not configured');
    }
    const raw = await callOpenRouter(req, or.apiKey, or.model); // same request
    if (raw === null) {
      throw new ProviderUnavailableError('Both providers failed');
    }
    logProvider('OpenRouter');
    return { rawText: raw, provider: 'OpenRouter' };
  }
}
