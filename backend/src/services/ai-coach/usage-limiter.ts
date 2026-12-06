/**
 * In-memory sliding-window limiter guarding the AI evaluation endpoint, so a
 * free-tier Gemini quota is not burnt by one browser or a burst of traffic.
 * Only requests that would actually call the model are counted; reading an
 * existing evaluation is free. Per process: a multi-instance deployment would
 * need a shared store (documented limitation).
 */
export class UsageLimiter {
  private readonly hits = new Map<string, number[]>();
  readonly limit: number;
  readonly windowMs: number;
  private readonly now: () => number;

  constructor(limit: number, windowMs: number, now: () => number = Date.now) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.now = now;
  }

  /** Records a hit if allowed; otherwise says how long to wait. */
  take(key: string): { ok: true } | { ok: false; retryAfterSeconds: number } {
    const now = this.now();
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((recent[0]! + this.windowMs - now) / 1000)) };
    }
    recent.push(now);
    this.hits.set(key, recent);
    return { ok: true };
  }

  reset(): void {
    this.hits.clear();
  }
}

/** Per participant: 5 model calls per 15 minutes. */
export const participantLimiter = new UsageLimiter(5, 15 * 60_000);
/** Whole server: 10 model calls per minute (below typical free-tier per-minute limits). */
export const globalLimiter = new UsageLimiter(10, 60_000);
