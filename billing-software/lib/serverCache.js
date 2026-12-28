// lib/serverCache.ts
// Lightweight, concurrency-safe in-memory server cache with prefix invalidation.
const store = new Map();
const inFlight = new Map();
const MAX_CACHE_ENTRIES = 500;
/**
 * Fetches data using an in-memory cache with automatic in-flight deduplication.
 */
export async function cachedFetch(key, ttlMs, fetcher) {
    const existing = store.get(key);
    if (existing && Date.now() < existing.expiresAt) {
        return existing.value;
    }
    const running = inFlight.get(key);
    if (running) {
        return running;
    }
    const promise = (async () => {
        try {
            const value = await fetcher();
            if (store.size >= MAX_CACHE_ENTRIES) {
                store.clear();
            }
            store.set(key, {
                value,
                expiresAt: Date.now() + ttlMs,
            });
            return value;
        }
        finally {
            inFlight.delete(key);
        }
    })();
    inFlight.set(key, promise);
    return promise;
}
/**
 * Invalidates all cached keys starting with any of the given prefixes.
 */
export function invalidateCache(...prefixes) {
    for (const prefix of prefixes) {
        for (const key of Array.from(store.keys())) {
            if (key.startsWith(prefix)) {
                store.delete(key);
            }
        }
    }
}
