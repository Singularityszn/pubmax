import "server-only";

// Store-backed honest-observedAt overlay for the freshness spine.
//
// The freshness registry resolves each dataset's stamp from its committed disk
// artifact. Some feeds are refreshed by the Vercel cron plane into a
// DURABLE store (not a committed file, which is read-only on serverless).
// For those feeds, the disk timestamp can freeze at the last commit. This
// overlay returns store-observed time so /api/freshness and freshness audit
// report the truth. The combined What's-On feed reads its generatedAt from the
// durable listings store when that store answers, with the bundled artifact as
// fallback.
//
// HARD RULE: a dataset id may only appear here when the cron's write IS what
// that dataset serves, so the served file's real staleness keeps alerting.
//
// Fail-soft and env-gated: when no durable store is configured (local/test) or a
// store read fails, the feed is simply absent from the overlay and the caller
// keeps the disk-derived stamp — behaviour-identical to before this plane.

import type { StoreRead } from "@/lib/freshness";
import { errorMessage } from "@/lib/storeBackend";
import { isSupabaseConfigured } from "@/lib/supabase";
import { weatherSnapshotStore } from "@/lib/weatherSnapshotStore";
import { whatsOnListingStore } from "@/lib/whatsOnListingStore";

// Registry dataset id → the store that holds its honest observedAt.
export const WHATS_ON_FEED_KEY = "whats_on";
export const WEATHER_DATASET_ID = "weather";

/**
 * Resolve store-backed observedAt for the cron-plane feeds. Returns a map of
 * registry dataset id → ISO observedAt for every feed the store can answer for.
 * NEVER throws; a store miss/failure just omits that id.
 */
export async function resolveStoreObservedAt(): Promise<Record<string, string>> {
  const overlay: Record<string, string> = {};

  try {
    const snapshot = await weatherSnapshotStore().readSnapshot();
    if (snapshot?.generatedAt) overlay[WEATHER_DATASET_ID] = snapshot.generatedAt;
  } catch {
    // fail-soft: keep the disk stamp
  }

  try {
    const snapshot = await whatsOnListingStore().readGeneratedAt();
    if (!snapshot.failed && snapshot.generatedAt) {
      overlay[WHATS_ON_FEED_KEY] = snapshot.generatedAt;
    }
  } catch {
    // fail-soft: keep the disk stamp
  }

  return overlay;
}

/**
 * Resolve the real four-way outcome (unconfigured / unreachable / empty / ok)
 * of each store-backed dataset, so an unreachable store is never read as
 * "fresh" or as "stale".
 */
export async function resolveDurableFeedStoreReads(): Promise<Record<string, StoreRead>> {
  const whatsOn = await readDurableWhatsOnStamp();
  const weather = await readDurableWeatherStamp();
  return {
    [WHATS_ON_FEED_KEY]: whatsOn,
    [WEATHER_DATASET_ID]: weather,
  };
}

/**
 * The weather feed's stamp lives in the table it serves, not in feed_freshness,
 * and the committed public/data/weather/latest.json is a read-only fallback on
 * Vercel that can only ever age. So the store is what the registry measures,
 * and a runtime with no store is unmeasurable rather than stale.
 */
async function readDurableWeatherStamp(): Promise<StoreRead> {
  if (!isSupabaseConfigured()) return { kind: "unconfigured" };

  try {
    const snapshot = await weatherSnapshotStore().readSnapshot();
    if (!snapshot?.generatedAt) return { kind: "empty" };
    return { kind: "ok", observedAt: snapshot.generatedAt };
  } catch (err) {
    return { kind: "unreachable", error: errorMessage(err) };
  }
}

async function readDurableWhatsOnStamp(): Promise<StoreRead> {
  if (!isSupabaseConfigured()) return { kind: "unconfigured" };

  try {
    const snapshot = await whatsOnListingStore().readGeneratedAt();
    if (snapshot.failed) {
      return {
        kind: "unreachable",
        error: snapshot.failure ?? "durable What's-On store could not be read",
      };
    }
    if (!snapshot.generatedAt) return { kind: "empty" };
    return { kind: "ok", observedAt: snapshot.generatedAt };
  } catch (err) {
    return { kind: "unreachable", error: errorMessage(err) };
  }
}

