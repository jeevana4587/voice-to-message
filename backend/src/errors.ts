export type PipelineStep =
  | 'speech-to-text'
  | 'payload extraction'
  | 'message writing';

/** Exact message shown when any required key/model env var is missing. */
export const CONFIG_NOT_SET_MESSAGE =
  'key not set. Set environment keys to process voice messages.';

export class ConfigError extends Error {
  readonly missingVars: string[];

  constructor(missingVars: string[]) {
    super(CONFIG_NOT_SET_MESSAGE);
    this.name = 'ConfigError';
    this.missingVars = missingVars;
  }
}

export class AudioValidationError extends Error {
  readonly statusCode: number;
  readonly code?: string;

  constructor(message: string, statusCode = 400, code?: string) {
    super(message);
    this.name = 'AudioValidationError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export class StepError extends Error {
  readonly step: PipelineStep;
  readonly statusCode: number;

  constructor(step: PipelineStep, message: string, statusCode = 502) {
    super(message);
    this.name = 'StepError';
    this.step = step;
    this.statusCode = statusCode;
  }
}
