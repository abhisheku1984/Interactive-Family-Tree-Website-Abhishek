/**
 * Small in-memory sliding-window limiter for authentication endpoints.
 * Deliberately not shared across processes: good enough for a single instance,
 * and it fails closed (blocks) rather than open under load.
 */
export function createRateLimiter({ windowMs, maxAttempts, now = () => Date.now() }) {
  const hits = new Map();

  function prune(timestamp) {
    for (const [key, stamps] of hits) {
      const live = stamps.filter((t) => timestamp - t < windowMs);
      if (live.length) hits.set(key, live);
      else hits.delete(key);
    }
  }

  return {
    check(key) {
      const timestamp = now();
      const stamps = (hits.get(key) || []).filter((t) => timestamp - t < windowMs);
      if (stamps.length >= maxAttempts) {
        const retryAfterMs = windowMs - (timestamp - stamps[0]);
        return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)) };
      }
      return { allowed: true };
    },
    record(key) {
      const timestamp = now();
      const stamps = (hits.get(key) || []).filter((t) => timestamp - t < windowMs);
      stamps.push(timestamp);
      hits.set(key, stamps);
      if (hits.size > 5000) prune(timestamp);
    },
    reset(key) {
      hits.delete(key);
    },
  };
}
