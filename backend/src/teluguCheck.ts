import { TELUGU_BLOCK_RE } from './english';

/** <500 characters. */
export const MAX_READBACK_CHARS = 500;
/** TTS `text` limit is 2500; read-backs are <500; English input cap for readback. */
export const MAX_ENGLISH_INPUT_CHARS = 600;

/** Telugu script present (any char in U+0C00–U+0C7F). */
export function hasTeluguScript(text: string): boolean {
  return TELUGU_BLOCK_RE.test(text);
}

const URL_RE = /\b(?:https?:\/\/|www\.|[a-z0-9-]+\.[a-z]{2,})/i;
const HTML_RE = /<\/?[a-z][\s\S]*?>/i;
// markdown: emphasis, headings, links, images, code, blockquotes, lists
const MARKDOWN_RE = /(\*\*?|__|~~|`{1,3}|^\s{0,3}#{1,6}\s|\[[^\]]*\]\([^)]*\)|!\[[^\]]*\]|^\s*>\s|^\s*[-*+]\s|^\s*\d+\.\s)/m;

/** No URLs, no HTML, no markdown. */
export function isPlainText(text: string): boolean {
  return !URL_RE.test(text) && !HTML_RE.test(text) && !MARKDOWN_RE.test(text);
}

/** Digit runs incl. times (5:00) and amounts (1,25,000 / 500). Keep order. */
export function extractNumbers(text: string): string[] {
  const matches = text.match(/\d+(?:[.,:]\d+)*/g);
  return matches ? matches : [];
}

/** Every number in English must appear as the same digits in Telugu. */
export function numbersPreserved(english: string, telugu: string): boolean {
  const nums = extractNumbers(english);
  return nums.every((n) => telugu.includes(n));
}

export interface ReadbackCheckResult {
  ok: boolean;
  hasTeluguScript: boolean;
  plainText: boolean;
  under500: boolean;
  numbersPreserved: boolean;
}

export function checkTeluguReadback(english: string, telugu: string): ReadbackCheckResult {
  const hasScript = hasTeluguScript(telugu);
  const plain = isPlainText(telugu);
  const under500 = telugu.trim().length > 0 && telugu.trim().length < MAX_READBACK_CHARS;
  const numbers = numbersPreserved(english, telugu);
  return {
    ok: hasScript && plain && under500 && numbers,
    hasTeluguScript: hasScript,
    plainText: plain,
    under500,
    numbersPreserved: numbers,
  };
}
