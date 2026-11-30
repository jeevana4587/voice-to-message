import { z } from 'zod';

export const INSTRUCTION_STYLES = [
  'professional',
  'respectful',
  'polite',
  'friendly',
  'casual',
  'formal',
] as const;

export const AUDIENCE_TYPES = [
  'family',
  'customer',
  'client',
  'colleague',
  'other',
] as const;

export const VoiceMessagePayloadSchema = z
  .object({
    transcript: z.string(),
    instruction: z
      .object({
        action: z.string(),
        // Feature correction: output language is ALWAYS English.
        output_language: z.literal('English'),
        // Feature 2: several styles allowed; [] = none stated. (was `style`.)
        styles: z.array(z.enum(INSTRUCTION_STYLES)),
      })
      .strict(),
    audience: z
      .object({
        type: z.enum(AUDIENCE_TYPES).nullable(),
        name: z.string().nullable(),
      })
      .strict(),
    message: z
      .object({
        meaning_en: z.string(),
        is_negative: z.boolean().nullable(),
        facts: z
          .object({
            people: z.array(z.string()),
            money: z.array(z.string()),
            dates_times: z.array(z.string()),
            places: z.array(z.string()),
            // Key stated details that aren't name/amount/date/place.
            other: z.array(z.string()),
          })
          .strict(),
      })
      .strict(),
  })
  .strict();

export type VoiceMessagePayload = z.infer<typeof VoiceMessagePayloadSchema>;

/** Payload subset given to the message writer. NOT the raw transcript. */
export type MessageWriterInput = Omit<VoiceMessagePayload, 'transcript'>;

export function toMessageWriterInput(
  payload: VoiceMessagePayload,
): MessageWriterInput {
  const { transcript: _transcript, ...rest } = payload;
  return rest;
}

/**
 * Standard JSON Schema passed to Gemini `generationConfig.responseJsonSchema`.
 */
export const GEMINI_RESPONSE_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['transcript', 'instruction', 'audience', 'message'],
  properties: {
    transcript: {
      type: 'string',
      description: 'The exact input transcript copied verbatim.',
    },
    instruction: {
      type: 'object',
      additionalProperties: false,
      required: ['action', 'output_language', 'styles'],
      properties: {
        action: {
          type: 'string',
          description: 'What the user wants the app to do (e.g. write message, reply, inform).',
        },
        output_language: {
          type: 'string',
          enum: ['English'],
          description: 'Output language is ALWAYS English.',
        },
        styles: {
          type: 'array',
          description:
            'All requested styles from the allowed list; [] if none stated. Keep every one (e.g. respectful, professional, polite).',
          items: { type: 'string', enum: [...INSTRUCTION_STYLES] },
        },
      },
    },
    audience: {
      type: 'object',
      additionalProperties: false,
      required: ['type', 'name'],
      properties: {
        type: {
          type: ['string', 'null'],
          enum: [...AUDIENCE_TYPES, null],
          description: 'Recipient category if stated, else null.',
        },
        name: {
          type: ['string', 'null'],
          description: 'Recipient name if stated, else null.',
        },
      },
    },
    message: {
      type: 'object',
      additionalProperties: false,
      required: ['meaning_en', 'is_negative', 'facts'],
      properties: {
        meaning_en: {
          type: 'string',
          description: 'Clear English statement of what the user wants to communicate to the recipient.',
        },
        is_negative: {
          type: ['boolean', 'null'],
          description: 'True if refusing/declining/cancelling/bad news; false if positive/affirmative; null if neutral/unclear.',
        },
        facts: {
          type: 'object',
          additionalProperties: false,
          required: ['people', 'money', 'dates_times', 'places', 'other'],
          properties: {
            people: { type: 'array', items: { type: 'string' } },
            money: { type: 'array', items: { type: 'string' } },
            dates_times: { type: 'array', items: { type: 'string' } },
            places: { type: 'array', items: { type: 'string' } },
            other: {
              type: 'array',
              items: { type: 'string' },
              description:
                'Key stated details that are not a name, amount, date, or place (e.g. "last payment"). Only what was said.',
            },
          },
        },
      },
    },
  },
} as const;
