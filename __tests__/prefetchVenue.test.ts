import { describe, it, expect, vi } from "vitest";

import {
  createPrefetch,
  type PrefetchDeps,
} from "@/lib/prefetchVenue";

// Pure-logic tests only — node env, no DOM. `fetch`, the connection descriptor,
// and the idle scheduler are all injected so we assert the gating + fire-once +
// abort behaviour deterministically without timers or the network.

// A synchronous scheduler: runs the callback immediately unless cancelled first.
// Lets us assert fetch behaviour without real setTimeout. It records the delay
// so we can also check the idle delay is plumbed through.
function syncScheduler() {
  const delays: number[] = [];
  return {
    delays,
    schedule: (run: () => void, delayMs: number) => {
      delays.push(delayMs);
      let cancelled = false;
      // Run on the next microtask so a caller's `cancel()` (returned
      // synchronously) can still pre-empt it — mirrors setTimeout ordering.
      queueMicrotask(() => {
        if (!cancelled) run();
      });
      return { cancel: () => (cancelled = true) };
    },
  };
}

function makeDeps(overrides: Partial<PrefetchDeps> = {}): {
  deps: PrefetchDeps;
  fetch: ReturnType<typeof vi.fn>;
} {
  const fetch = vi.fn(() => Promise.resolve({}));
  const deps: PrefetchDeps = {
    fetch,
    connection: null,
    seen: new Set<string>(),
    schedule: syncScheduler().schedule,
    ...overrides,
  };
  return { deps, fetch };
}

const flush = () => new Promise((resolve) => queueMicrotask(() => resolve(null)));

describe("createPrefetch — fire-once + abort safety", () => {
  it("cancel() after the fetch fires aborts the in-flight request", async () => {
    let seenSignal: AbortSignal | undefined;
    const fetch = vi.fn((_url: string, init?: { signal?: AbortSignal }) => {
      seenSignal = init?.signal;
      return new Promise(() => {}); // never resolves — stays in-flight
    });
    const { deps } = makeDeps({ fetch });
    const handle = createPrefetch(deps)("venue-1");
    await flush();
    expect(seenSignal?.aborted).toBe(false);
    handle.cancel();
    expect(seenSignal?.aborted).toBe(true);
  });
});
