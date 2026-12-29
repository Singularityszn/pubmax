import "server-only";

import type { StoreRead } from "@/lib/freshness";
import { errorMessage } from "@/lib/storeBackend";
import { isSupabaseConfigured } from "@/lib/supabase";
import { weatherSnapshotStore } from "@/lib/weatherSnapshotStore";
import { whatsOnListingStore } from "@/lib/whatsOnListingStore";

// Only include feeds where the cron writes to the store the site serves.
export const WHATS_ON_FEED_KEY = "whats_on";
export const WEATHER_DATASET_ID = "weather";

export async function resolveFreshnessStores() {
  const configured = isSupabaseConfigured();
  const [whatsOn, weather] = await Promise.all([readWhatsOnStamp(), readWeatherStamp()]);
  const reads = { [WHATS_ON_FEED_KEY]: whatsOn, [WEATHER_DATASET_ID]: weather };

  // Memory can override a file stamp, but it cannot prove a durable store is fresh.
  const overlay: Record<string, string> = {};
  const durableReads: Record<string, StoreRead> = {};
  for (const [id, read] of Object.entries(reads)) {
    if (read.kind === "ok") overlay[id] = read.observedAt;
    durableReads[id] = configured ? read : { kind: "unconfigured" };
  }
  return { overlay, durableReads };
}

async function readWeatherStamp(): Promise<StoreRead> {
  try {
    const snapshot = await weatherSnapshotStore().readSnapshot();
    if (!snapshot?.generatedAt) return { kind: "empty" };
    return { kind: "ok", observedAt: snapshot.generatedAt };
  } catch (err) {
    return { kind: "unreachable", error: errorMessage(err) };
  }
}

async function readWhatsOnStamp(): Promise<StoreRead> {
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

