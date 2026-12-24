import type { Request } from "express";

type Bucket = { hits: number[]; };

const buckets = new Map<string, Bucket>();
let lastSweep = Date.now();

function sweep(now: number) {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [key, bucket] of buckets) {
    if (bucket.hits.length === 0 || bucket.hits[bucket.hits.length - 1] < now - 60 * 60_000) buckets.delete(key);
  }
}

export type LimitResult = { ok: true } | { ok: false; retryAfterSeconds: number };

/** Sliding-window limiter kept in process memory. One instance per service is enough here. */
export function limit(key: string, max: number, windowMs: number, now = Date.now()): LimitResult {
  if (process.env.RATE_LIMIT_DISABLED === "1") return { ok: true };
  sweep(now);
  const bucket = buckets.get(key) ?? { hits: [] };
  const cutoff = now - windowMs;
  bucket.hits = bucket.hits.filter(at => at > cutoff);
  if (bucket.hits.length >= max) {
    buckets.set(key, bucket);
    const retryAfterSeconds = Math.max(1, Math.ceil((bucket.hits[0] + windowMs - now) / 1000));
    return { ok: false, retryAfterSeconds };
  }
  bucket.hits.push(now);
  buckets.set(key, bucket);
  return { ok: true };
}

/** Client address as seen by the platform's edge; X-Forwarded-For is only trusted one hop deep. */
export function clientIp(req: Request): string {
  const forwarded = req.ip || req.socket.remoteAddress || "unknown";
  return forwarded.replace(/^::ffff:/, "");
}

export const LIMITS = {
  // Many people share one carrier address (mobile networks especially), so this
  // stays loose enough that neighbours do not block each other.
  createRoomPerIp: { max: 30, windowMs: 60 * 60_000 },
  joinPerRoom: { max: 20, windowMs: 10 * 60_000 },
  messagesPerToken: { max: 30, windowMs: 60_000 },
  imagesPerToken: { max: 60, windowMs: 60_000 },
  editsPerToken: { max: 30, windowMs: 60_000 },
};

export function resetLimits() {
  buckets.clear();
}
