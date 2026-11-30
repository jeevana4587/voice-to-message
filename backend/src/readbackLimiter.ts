/**
 * In-memory rate limiting for the paid TTS proxy. NO message content stored;
 * only timestamps keyed by IP. Nothing written to disk or logs.
 */

interface Bucket {
  hour: number[]; // timestamps ms within last hour
  day: number[]; // timestamps ms within last 24h
}

const buckets = new Map<string, Bucket>();
const dayTotal: number[] = []; // global timestamps for daily cap

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

function prune(arr: number[], now: number, windowMs: number): number[] {
  const cutoff = now - windowMs;
  return arr.filter((t) => t > cutoff);
}

export function clientIp(req: { ip?: string; headers: Record<string, unknown>; socket?: { remoteAddress?: string } }): string {
  // do not trust spoofable X-Forwarded-For blindly; use Express-resolved req.ip
  return req.ip ?? req.socket?.remoteAddress ?? 'unknown';
}

export interface RateLimitDecision {
  allowed: boolean;
  reason?: 'hourly-per-ip' | 'daily-global';
}

export function checkAndConsume(
  key: string,
  limits: { maxPerHourPerIp: number; maxPerDay: number },
  now = Date.now(),
): RateLimitDecision {
  // prune global daily
  for (let i = dayTotal.length - 1; i >= 0; i -= 1) {
    if (dayTotal[i] <= now - DAY_MS) dayTotal.splice(i, 1);
  }

  // global daily cap
  if (dayTotal.length >= limits.maxPerDay) {
    return { allowed: false, reason: 'daily-global' };
  }

  const bucket = buckets.get(key) ?? { hour: [], day: [] };
  bucket.hour = prune(bucket.hour, now, HOUR_MS);
  bucket.day = prune(bucket.day, now, DAY_MS);

  // per-IP hourly
  if (bucket.hour.length >= limits.maxPerHourPerIp) {
    buckets.set(key, bucket);
    return { allowed: false, reason: 'hourly-per-ip' };
  }

  bucket.hour.push(now);
  bucket.day.push(now);
  buckets.set(key, bucket);
  dayTotal.push(now);
  return { allowed: true };
}

/** Test helper. */
export function _resetLimiter(): void {
  buckets.clear();
  dayTotal.length = 0;
}
