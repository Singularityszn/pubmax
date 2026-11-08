// PostHog feature flags in the browser. Merged work can ship switched off and
// be turned on in PostHog, for a percentage or for one device, with no deploy.
// docs/SOFT_LAUNCH_RUNBOOK.md (Feature flags) says how to add and roll out one.
//
// Nothing is sent before analytics consent or under Do-Not-Track: the read
// answers its default. With consent it asks the first-party /ingest proxy once
// per page with the consented `anon_` id only (lib/posthog/posthogFlags.ts).
// The browser SDK's own flag request stays off (lib/posthogClient.ts).

import { analyticsCollectionAllowed, anonymousAnalyticsId } from "@/lib/analytics";
import {
  fetchPosthogFlags,
  flagValue,
  type PosthogFlags,
} from "@/lib/posthog/posthogFlags";

const BROWSER_FLAGS_URL = "/ingest/flags/?v=2";
const BROWSER_FLAGS_TIMEOUT_MS = 1_500;

export type FlagReadOptions = {
  fetcher?: typeof fetch;
  timeoutMs?: number;
};

let pageFlags: { distinctId: string; flags: Promise<PosthogFlags | null> } | null = null;

/**
 * Read one boolean flag. `fallback` is what the feature does when PostHog is
 * unreachable or the person has not consented, so it must be the safe state.
 */
export async function readBrowserFlag(
  key: string,
  fallback: boolean,
  options: FlagReadOptions = {},
): Promise<boolean> {
  if (!analyticsCollectionAllowed()) return fallback;
  const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim();
  const distinctId = anonymousAnalyticsId();
  if (!token || !distinctId) return fallback;
  if (pageFlags?.distinctId !== distinctId) {
    const flags = fetchPosthogFlags({
      url: BROWSER_FLAGS_URL,
      token,
      distinctId,
      fetcher: options.fetcher ?? fetch,
      timeoutMs: options.timeoutMs ?? BROWSER_FLAGS_TIMEOUT_MS,
    });
    const entry = { distinctId, flags };
    pageFlags = entry;
    // A failed read is not kept for the page: the next read asks again.
    void flags.then((answer) => {
      if (!answer && pageFlags === entry) pageFlags = null;
    });
  }
  return flagValue(await pageFlags.flags, key, fallback);
}
