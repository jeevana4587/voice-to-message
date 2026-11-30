import type {
  HealthResponse,
  VoiceMessageResult,
} from '../types/voiceMessage'

/** Exact short notice shown when any key/model is not set. */
export const KEY_NOT_SET_MESSAGE =
  'key not set. Set environment keys to process voice messages.'

/** Friendly, no-technical-details messages naming which step failed. */
export const STEP_MESSAGES = {
  hearing: 'Just say that again. We could not understand it.', // couldn't hear / not understood
  understanding: 'Could not understand it. Please try again.', // payload extraction
  writing: 'Could not write the message. Please try again.', // message writing
  onlyTelugu: 'This is only for Telugu. Please speak in Telugu, not another language.',
} as const

export class ApiClientError extends Error {
  readonly friendlyMessage: string

  constructor(friendlyMessage: string) {
    super(friendlyMessage)
    this.name = 'ApiClientError'
    this.friendlyMessage = friendlyMessage
  }
}

interface BackendErrorBody {
  step?: string
  code?: string
  error?: string
}

function toFriendlyError(body: BackendErrorBody | null): string {
  // Never surface technical details; map known codes/steps to friendly text.
  if (body?.code === 'CONFIG_NOT_SET') return KEY_NOT_SET_MESSAGE
  if (body?.code === 'AUDIO_TOO_LONG') return 'Recording is too long. Please keep it under 30 seconds.'
  if (body?.code === 'ONLY_TELUGU' || body?.error === 'ONLY_TELUGU') return STEP_MESSAGES.onlyTelugu
  if (body?.step === 'speech-to-text') return STEP_MESSAGES.hearing
  if (body?.step === 'payload extraction') return STEP_MESSAGES.understanding
  if (body?.step === 'message writing') return STEP_MESSAGES.writing
  return 'Something went wrong. Please try again.'
}

export async function fetchHealth(): Promise<HealthResponse> {
  const response = await fetch('/api/health')
  if (!response.ok) {
    throw new Error('Health check failed')
  }
  return (await response.json()) as HealthResponse
}

async function postForResult(
  url: string,
  init: RequestInit,
  signal?: AbortSignal,
): Promise<VoiceMessageResult> {
  let response: Response
  try {
    response = await fetch(url, { ...init, signal })
  } catch {
    // network error OR aborted (60s processing timeout): friendly only
    throw new ApiClientError(
      'Could not reach the server. Please check your connection and try again.',
    )
  }

  if (!response.ok) {
    let errorBody: BackendErrorBody | null = null
    try {
      errorBody = (await response.json()) as BackendErrorBody
    } catch {
      errorBody = null
    }
    throw new ApiClientError(toFriendlyError(errorBody))
  }

  return (await response.json()) as VoiceMessageResult
}

export async function processVoiceAudio(
  wavBlob: Blob,
  signal?: AbortSignal,
): Promise<VoiceMessageResult> {
  const formData = new FormData()
  formData.append('audio', wavBlob, 'recording.wav')
  return postForResult('/api/voice-message', { method: 'POST', body: formData }, signal)
}

/** Development-only: run steps 1-2 from a pasted transcript (no recording). */
export async function processDevTranscript(
  transcript: string,
  signal?: AbortSignal,
): Promise<VoiceMessageResult> {
  return postForResult(
    '/api/dev/transcript',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcript }),
    },
    signal,
  )
}
export interface ReadbackResult { telugu: string; audio: string | null; mimeType: string | null }
export const READBACK_ERROR = 'Could not create the read-back. Please try again.'
export const TRY_AGAIN_IN_A_MINUTE = 'try again in a minute'
/** Feature 3: Telugu read-back. english (possibly edited) only; skipAudio dev. */
export async function requestReadback(english: string, skipAudio = false, signal?: AbortSignal): Promise<ReadbackResult> {
  let response: Response
  try {
    response = await fetch('/api/readback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ english, skipAudio }), signal })
  } catch { throw new ApiClientError(READBACK_ERROR) }
  if (!response.ok) {
    let body: BackendErrorBody | null = null
    try { body = (await response.json()) as BackendErrorBody } catch { body = null }
    if (body?.code === 'CONFIG_NOT_SET') throw new ApiClientError(KEY_NOT_SET_MESSAGE)
    if (response.status === 429) throw new ApiClientError(TRY_AGAIN_IN_A_MINUTE)
    throw new ApiClientError(READBACK_ERROR)
  }
  return (await response.json()) as ReadbackResult
}
