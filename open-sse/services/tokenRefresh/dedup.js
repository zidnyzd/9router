const REFRESH_RESULT_TTL_MS = 10_000;
const refreshDedupCache = new Map();

// Single-use refresh providers (MiniMax) burn the token on every send, and the
// per-token TTL below only dedupes *identical* token values inside one process.
// Two paths (background scheduler + request path / usage route) can hold different
// snapshots of the same connection, so the loser sends an already-spent token and
// gets invalid_grant. This map is a cross-path single-flight per provider: while a
// refresh is running, later callers await that same promise instead of sending.
const PROVIDER_INFLIGHT = new Map();

export async function dedupRefresh(provider, oldToken, fn, log) {
  if (!oldToken) return fn();
  const key = `${provider}:${oldToken}`;
  const hit = refreshDedupCache.get(key);
  if (hit) {
    if (hit.promise) {
      log?.info?.("TOKEN_REFRESH", `Reusing in-flight refresh for ${provider}`);
      return hit.promise;
    }
    if (hit.expiresAt > Date.now()) {
      log?.info?.("TOKEN_REFRESH", `Reusing recent refresh result for ${provider}`);
      return hit.result;
    }
    refreshDedupCache.delete(key);
  }

  // One refresh per provider at a time. A caller that piles in behind an in-flight
  // refresh waits for it and reuses its result rather than burning a second token.
  const running = PROVIDER_INFLIGHT.get(provider);
  if (running) {
    log?.info?.("TOKEN_REFRESH", `Awaiting in-flight refresh for ${provider} (single-use token safety)`);
    const shared = await running.catch(() => null);
    const cached = refreshDedupCache.get(key);
    if (shared) return shared;
    if (cached && !cached.promise && cached.expiresAt > Date.now()) return cached.result;
  }

  const promise = (async () => {
    try {
      const result = await fn();
      refreshDedupCache.set(key, { result, expiresAt: Date.now() + REFRESH_RESULT_TTL_MS });
      return result;
    } catch (err) {
      refreshDedupCache.delete(key);
      throw err;
    } finally {
      PROVIDER_INFLIGHT.delete(provider);
    }
  })();
  PROVIDER_INFLIGHT.set(provider, promise);
  refreshDedupCache.set(key, { promise });
  return promise;
}
