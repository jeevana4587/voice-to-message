/**
 * Feature 3 English-quality checks. CODE CHECK, no model.
 * The English output must contain no Telugu script and no romanized Telugu.
 */

/** Telugu Unicode block U+0C00–U+0C7F. */
export const TELUGU_BLOCK_RE = /[\u0C00-\u0C7F]/;

/**
 * Small EDITABLE list of common romanized Telugu words to reject.
 * (matched case-insensitively, whole word). Keep this short; extend as needed.
 */
export const ROMANIZED_TELUGU_BLOCKLIST: string[] = [
  'repu',
  'repuve',
  'todu',
  'le',
  'ledu',
  'ledhu',
  'leku',
  'vaddu',
  'vaddhu',
  'nenu',
  'nuvvu',
  'memu',
  'meeru',
  'miru',
  'naku',
  'naa',
  'mee',
  'meeku',
  'undi',
  'undhi',
  'unnayi',
  'untundi',
  'untunnaru',
  'untaru',
  'vastadi',
  'vasthadi',
  'vastundi',
  'vastunnaru',
  'vacchindi',
  'vachindi',
  'chesi',
  'chesina',
  'cheyyandi',
  'cheyyi',
  'cheyandi',
  'chala',
  'aithu',
  'aythu',
  'aipo',
  'mundu',
  'tarvata',
  'taruvata',
  'ravali',
  'raaledu',
  'gurinchi',
  'gurinchhi',
  'ki',
  'ku',
];

export interface EnglishCheckResult {
  ok: boolean;
  hasTeluguScript: boolean;
  romanizedTelugu: string[];
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** True if any character is in the Telugu Unicode block U+0C00–U+0C7F. */
export function hasTeluguScript(text: string): boolean {
  return TELUGU_BLOCK_RE.test(text);
}

/** Returns which blocklisted romanized-Telugu words appear (whole word, case-insensitive). */
export function findRomanizedTelugu(text: string): string[] {
  const found: string[] = [];
  for (const word of ROMANIZED_TELUGU_BLOCKLIST) {
    const re = new RegExp(`\\b${escapeRegExp(word)}\\b`, 'i');
    if (re.test(text)) found.push(word);
  }
  return found;
}

/** Non-empty check + no Telugu script + no romanized Telugu. */
export function checkEnglish(text: string, maxLength = 4000): EnglishCheckResult {
  const hasScript = hasTeluguScript(text);
  const romanized = findRomanizedTelugu(text);
  const ok =
    text.trim().length > 0 &&
    text.trim().length <= maxLength &&
    !hasScript &&
    romanized.length === 0;
  return { ok, hasTeluguScript: hasScript, romanizedTelugu: romanized };
}
