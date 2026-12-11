import { LRUCache } from "lru-cache";

export interface CacheOptions {
  /** Max entries. */
  max?: number;
  /** Default TTL in milliseconds. */
  ttlMs?: number;
}

export interface TtlCache<V> {
  get(key: string): V | undefined;
  set(key: string, value: V, ttlMs?: number): void;
  delete(key: string): void;
  clear(): void;
  getOrSet(key: string, ttlMs: number, fn: () => Promise<V>): Promise<V>;
  readonly size: number;
}

/**
 * TTL + LRU cache with in-flight de-duplication. Parallel Stremio requests for
 * the same title share one upstream search instead of hammering indexers.
 */
export function createCache<V>(opts: CacheOptions = {}): TtlCache<V> {
  const ttl = opts.ttlMs ?? 10 * 60_000;
  // Wrap values so `undefined` (and primitive) values are cacheable; lru-cache
  // requires object values.
  const store = new LRUCache<string, { value: V }>({
    max: opts.max ?? 1000,
    ttl,
    allowStale: false,
    updateAgeOnGet: false,
  });
  const inFlight = new Map<string, Promise<V>>();

  return {
    get(key) {
      return store.get(key)?.value;
    },
    set(key, value, ttlMs) {
      store.set(key, { value }, { ttl: ttlMs ?? ttl });
    },
    delete(key) {
      store.delete(key);
    },
    clear() {
      store.clear();
      inFlight.clear();
    },
    get size() {
      return store.size;
    },
    async getOrSet(key, ttlMs, fn) {
      const cached = store.get(key);
      if (cached !== undefined) return cached.value;
      const pending = inFlight.get(key);
      if (pending) return pending;
      const promise = fn()
        .then((value) => {
          store.set(key, { value }, { ttl: ttlMs });
          return value;
        })
        .finally(() => {
          inFlight.delete(key);
        });
      inFlight.set(key, promise);
      return promise;
    },
  };
}

export function cacheKey(parts: Array<string | number | undefined | null>): string {
  return parts.filter((p) => p !== undefined && p !== null && p !== "").join("|");
}
