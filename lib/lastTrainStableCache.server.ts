import "server-only";

type StableCacheEntry<T> = {
  expiresAt: number;
  promise: Promise<T>;
};

const caches = new Map<string, Map<string, StableCacheEntry<unknown>>>();
const MAX_ENTRIES_PER_NAMESPACE = 256;

export function cachedLastTrainValue<T>(
  namespace: string,
  key: string,
  ttlMs: number,
  load: () => Promise<T>,
  keep: (value: T) => boolean,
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

  const promise = load()
    .then((value) => {
      if (!keep(value)) cache?.delete(key);
      return value;
    })
    .catch((error: unknown) => {
      cache?.delete(key);
      throw error;
    });
  cache.set(key, { expiresAt: now + ttlMs, promise });
  while (cache.size > MAX_ENTRIES_PER_NAMESPACE) {
    const oldestKey = cache.keys().next().value as string | undefined;
    if (!oldestKey) break;
    cache.delete(oldestKey);
  }
  return promise;
}

// A shared producer may outlive its first request so a later request can reuse
// it. Keep that orphan work finite: three seconds gives the latency test's
// two-second producer time to help a second waiter, while avoiding the default
// nine-second read plus retry (up to eighteen seconds without a waiter).
export const LAST_TRAIN_SHARED_PRODUCER_TIMEOUT_MS = 3_000;

export function runSharedProducer<T>(
  load: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    LAST_TRAIN_SHARED_PRODUCER_TIMEOUT_MS,
  );
  return Promise.resolve()
    .then(() => load(controller.signal))
    .finally(() => clearTimeout(timer));
}

// Stable values are shared across requests, but a request must own only its
// wait. The producer must not receive one request's deadline, or a timed-out
// caller would cancel work that a second caller could still use.
export function awaitCachedValueForRequest<T>(
  producer: Promise<T>,
  signal: AbortSignal | undefined,
  fallback: T,
): Promise<T> {
  if (!signal) return producer;
  if (signal.aborted) return Promise.resolve(fallback);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: T) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      resolve(value);
    };
    const onAbort = () => finish(fallback);
    signal.addEventListener("abort", onAbort, { once: true });
    void producer.then(finish, () => finish(fallback));
  });
}

export function __resetLastTrainStableCache(): void {
  caches.clear();
}
