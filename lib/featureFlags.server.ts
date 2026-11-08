import "server-only";

// PostHog feature flags on the server. The same read as lib/featureFlags.ts,
// straight to PostHog EU. Without a distinct id it asks as the fixed server
// id, which suits an all-or-nothing switch. Pass a consented `anon_` id to
// roll out by percentage or to one device. An account id is refused: the read
// answers its default and sends nothing.

import {
  SERVER_FLAG_DISTINCT_ID,
  fetchPosthogFlags,
  flagValue,
} from "@/lib/posthog/posthogFlags";
import { posthogProjectToken } from "@/lib/posthogServer";

const SERVER_FLAGS_URL = "https://eu.i.posthog.com/flags/?v=2";
const SERVER_FLAGS_TIMEOUT_MS = 800;

export type ServerFlagReadOptions = {
  distinctId?: string;
  fetcher?: typeof fetch;
  timeoutMs?: number;
};

/**
 * Read one boolean flag. `fallback` is what the feature does when PostHog is
 * unreachable, so it must be the safe state. Read once per request: each read
 * is one PostHog request and waits up to the timeout.
 */
export async function readServerFlag(
  key: string,
  fallback: boolean,
  options: ServerFlagReadOptions = {},
): Promise<boolean> {
  const flags = await fetchPosthogFlags({
    url: SERVER_FLAGS_URL,
    token: posthogProjectToken(),
    distinctId: options.distinctId ?? SERVER_FLAG_DISTINCT_ID,
    fetcher: options.fetcher ?? fetch,
    timeoutMs: options.timeoutMs ?? SERVER_FLAGS_TIMEOUT_MS,
  });
  return flagValue(flags, key, fallback);
}
