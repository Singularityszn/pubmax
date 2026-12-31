// Open-Meteo night-area weather provider — the keyless fetch half of the cron
// weather plane. This is the SAME provider + contract as the legacy
// scripts/refresh_weather_snapshots.mjs (Open-Meteo forecast, current apparent
// temperature + weather code + wind + next-hour precipitation probability), but
// as a typed lib the serverless cron route can call directly.
//
// KEYS: none. Open-Meteo is keyless, so the weather feed always runs. There is
// no "missing key → skip" branch here (unlike the What's-On event providers) —
// that honesty is documented in the runbook.
//
// Every observation is validated through the shared row contract
// (validateWeatherObservation) before it leaves this module, so a malformed or
// out-of-range provider payload is DROPPED, never persisted as fake data.

import { FORECAST_POINTS, parseForecast, type AreaForecast } from "@/lib/weatherForecast.server";
import { LONDON_NIGHT_AREA_SLUGS, type LondonNightAreaSlug } from "@/lib/nightAreas";
import {
  validateWeatherObservation,
  type NightAreaWeatherObservation,
} from "@/lib/weatherSnapshots";
import { LONDON_NIGHT_AREA_COORDS } from "@/lib/weatherAreaCoords";
import { conditionForCode } from "@/lib/weatherCondition.mjs";

// Hours a single observation is considered current before it must expire (the
// cron re-runs well inside this window). Mirrors the legacy script's 12h.
const OBSERVATION_TTL_HOURS = 12;

export const WEATHER_FETCH_TIMEOUT_MS = 8_000;

function openMeteoUrl(weekly: boolean): string {
  const points = LONDON_NIGHT_AREA_SLUGS.map((slug) => LONDON_NIGHT_AREA_COORDS[slug]);
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.search = new URLSearchParams({
    latitude: points.map(([lat]) => lat).join(","),
    longitude: points.map(([, lng]) => lng).join(","),
    current: "apparent_temperature,weather_code,wind_speed_10m",
    hourly: weekly ? "precipitation_probability,apparent_temperature,weather_code" : "precipitation_probability",
    forecast_hours: weekly ? String(FORECAST_POINTS) : "1",
    timezone: "UTC",
  }).toString();
  return url.toString();
}

function observationFor(
  nightArea: LondonNightAreaSlug,
  payload: unknown,
  url: string,
): NightAreaWeatherObservation | null {
  if (!payload || typeof payload !== "object") return null;
  const body = payload as {
    current?: { time?: unknown; apparent_temperature?: unknown; weather_code?: unknown; wind_speed_10m?: unknown };
    hourly?: { precipitation_probability?: unknown[] };
  };
  const timeRaw = typeof body?.current?.time === "string" ? `${body.current.time}Z` : "";
  const observedAtMs = Date.parse(timeRaw);
  const feelsLikeC = body?.current?.apparent_temperature;
  const weatherCode = body?.current?.weather_code;
  const windKph = body?.current?.wind_speed_10m;
  const precip = body?.hourly?.precipitation_probability?.[0];
  if (![observedAtMs, feelsLikeC, weatherCode, windKph, precip].every((v) => Number.isFinite(v as number))) {
    // Loud-but-soft: a payload that doesn't satisfy the contract is skipped,
    // never coerced into a fake reading.
    console.warn(`[weather-provider] ${nightArea}: Open-Meteo payload did not satisfy the contract — skipped.`);
    return null;
  }
  const observedAt = new Date(observedAtMs).toISOString();
  return validateWeatherObservation({
    nightArea,
    observedAt,
    expiresAt: new Date(observedAtMs + OBSERVATION_TTL_HOURS * 3_600_000).toISOString(),
    condition: conditionForCode(weatherCode as number),
    feelsLikeC,
    precipitationProbabilityPct: precip,
    windKph,
    source: { sourceUrl: url, publisher: "Open-Meteo", publishedAt: observedAt },
  });
}

export type FetchObservationsResult = {
  observations: NightAreaWeatherObservation[];
  /** Areas whose provider call failed or whose payload was dropped. */
  skipped: LondonNightAreaSlug[];
};

export async function fetchNightAreaObservations({ weekly = false } = {}) {
  const url = openMeteoUrl(weekly);
  const fetchedAt = Date.now();
  const response = await fetch(url, {
    cache: "no-store",
    headers: { accept: "application/json", "user-agent": "PUBMAXX-weather-cron/1" },
    signal: AbortSignal.timeout(WEATHER_FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Open-Meteo returned ${response.status}`);
  const rows: unknown = await response.json();
  // Multi-location responses follow request order. A missing slot could shift every later area.
  if (!Array.isArray(rows) || rows.length !== LONDON_NIGHT_AREA_SLUGS.length) {
    throw new Error("Incomplete Open-Meteo location list");
  }
  const forecasts: AreaForecast[] = [];
  const observations: NightAreaWeatherObservation[] = [];
  const skipped: LondonNightAreaSlug[] = [];
  LONDON_NIGHT_AREA_SLUGS.forEach((slug, index) => {
    const observation = observationFor(slug, rows[index], url);
    if (observation) observations.push(observation);
    else skipped.push(slug);
    if (weekly) {
      const forecast = parseForecast(slug, rows[index]?.hourly, url, fetchedAt);
      if (forecast) forecasts.push(forecast);
    }
  });
  return { observations, skipped, forecasts };
}
