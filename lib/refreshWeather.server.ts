import "server-only";

import { cacheForecasts } from "@/lib/weatherForecast.server";
import { fetchNightAreaObservations } from "@/lib/weatherProvider";
import { weatherSnapshotStore } from "@/lib/weatherSnapshotStore";

export async function refreshWeather() {
  let fetched;
  try {
    fetched = await fetchNightAreaObservations({ weekly: true });
  } catch (err) {
    console.error("[cron:refresh-weather] provider fetch failed:", err instanceof Error ? err.message : String(err));
    return { status: "unavailable" } as const;
  }

  const { observations, skipped } = fetched;
  const generatedAt = new Date().toISOString();
  const [forecasts, outcome] = await Promise.all([
    cacheForecasts(fetched.forecasts),
    observations.length ? weatherSnapshotStore().writeSnapshot(observations, generatedAt) : null,
  ]);
  const total = observations.length + skipped.length;
  if (forecasts < total) console.warn(`[cron:refresh-weather] incomplete week: ${forecasts}/${total} areas refreshed.`);
  console.log(`[cron:refresh-weather] verified ${forecasts} weekly forecasts at ${generatedAt}.`);

  if (!outcome) {
    console.error(`[cron:refresh-weather] no valid observations (skipped ${skipped.length}).`);
    return { status: "empty", skipped } as const;
  }
  if (outcome.failed) {
    console.error("[cron:refresh-weather] durable write failed: snapshot NOT persisted.");
    return { status: "failed" } as const;
  }
  console.log(`[cron:refresh-weather] wrote ${outcome.written} observations at ${generatedAt} (skipped ${skipped.length}).`);
  return { status: "ok", summary: { generatedAt, written: outcome.written, forecasts, skipped } } as const;
}
