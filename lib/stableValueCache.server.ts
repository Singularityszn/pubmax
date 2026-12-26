import "server-only";

type StableCacheEntry<T> = {
  expiresAt: number;
  promise: Promise<T>;
};
type StableCaches = Map<string, Map<string, StableCacheEntry<unknown>>>;

// On the process, because a build gives pages and API routes their own copy of this module.
const shared = globalThis as typeof globalThis & { __pubmaxStableValues?: StableCaches };
const caches = (shared.__pubmaxStableValues ??= new Map());

/** The held value, the read already under way, or a new read. A value that `keep` refuses is not held. */
export function cachedStableValue<T>(
  namespace: string,
  key: string,
  ttlMs: number,
  load: () => Promise<T>,
  keep: (value: T) => boolean,
  maxEntries = 256,
): Promise<T> {
  let cache = caches.get(namespace);
  if (!cache) {
    cache = new Map();
    caches.set(namespace, cache);
  }

  const now = Date.now();
  const cached = cache.get(key) as StableCacheEntry<T> | undefined;
  if (cached && cached.expiresAt > now) {
    cache.delete(key);
    cache.set(key, cached);
    return cached.promise;
  }
  if (cached) cache.delete(key);

  const held = cache;
  const drop = () => {
    if (held.get(key) === entry) held.delete(key);
  };
  const promise = load()
    .then((value) => {
      if (!keep(value)) drop();
      return value;
    })
    .catch((error: unknown) => {
      drop();
      throw error;
    });
  const entry = { expiresAt: now + ttlMs, promise };
  held.set(key, entry);
  while (cache.size > maxEntries) {
    const oldestKey = cache.keys().next().value as string | undefined;
    if (!oldestKey) break;
    cache.delete(oldestKey);
  }
  return promise;
}

export function __resetStableValueCache(): void {
  caches.clear();
}
