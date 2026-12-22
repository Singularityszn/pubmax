type RunAskModule = typeof import("@/lib/ask/runAsk");

const started: Promise<unknown>[] = [];

/** The real records lookup, remembered so a test can wait for it. */
export function trackPalRecordsLookups(actual: RunAskModule): RunAskModule {
  return {
    ...actual,
    runAsk: (...args) => {
      const lookup = actual.runAsk(...args);
      started.push(lookup);
      return lookup;
    },
  };
}

/**
 * A turn on a faked clock can pass its deadline while the lookup still reads.
 * Those late reads call `fetch`, so they must end before the next test starts.
 */
export async function settlePalRecordsLookups(): Promise<void> {
  await Promise.allSettled(started.splice(0));
}
