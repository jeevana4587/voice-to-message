export type InstructionStyle =
  | 'professional'
  | 'respectful'
  | 'polite'
  | 'friendly'
  | 'casual'
  | 'formal'

export type AudienceType =
  | 'family'
  | 'customer'
  | 'client'
  | 'colleague'
  | 'other'
  | null


export interface VoiceMessagePayload {
  transcript: string
  instruction: {
    action: string
    // output language is always English
    output_language: 'English'
    // Feature 2: several styles; [] = none stated. (was `style`.)
    styles: InstructionStyle[]
  }
  audience: {
    type: AudienceType
    name: string | null
  }
  message: {
    meaning_en: string
    is_negative: boolean | null
    facts: {
      people: string[]
      money: string[]
      dates_times: string[]
      places: string[]
      other: string[]
    }
  }
}

/** Response from /api/voice-message and /api/dev/transcript. */
export interface VoiceMessageResult {
  payload: VoiceMessagePayload
  /** Written English message. */
  message: string | null
}

export interface HealthResponse {
  ok: boolean
  keyConfigured: boolean
  missingConfig?: string[]
  devToolsEnabled?: boolean
}
