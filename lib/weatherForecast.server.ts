import "server-only";

import { getCache } from "@vercel/functions";
import type { LondonNightAreaSlug, NightAreaSlug } from "@/lib/nightAreas";
import { coordsForNightArea } from "@/lib/weatherAreaCoords";
import { conditionForCode } from "@/lib/weatherCondition.mjs";
import { weatherKind, type PlanningForecast } from "@/lib/weatherSnapshots";

const HOUR = 3_600_000;
const WEEK = 7 * 24;
const MAX_AGE = 24 * HOUR;
// Cover the next six hours of requests, including the last interval's end.
export const FORECAST_POINTS = WEEK + 6 + 1;
const cache = getCache({ namespace: "night-weather-v1" });

type Hour = [feelsLikeC: number, precipitationProbabilityPct: number, weatherCode: number];
export type AreaForecast = {
  nightArea: LondonNightAreaSlug;
  fetchedAt: number;
  firstHour: number;
  hours: Hour[];
  sourceUrl: string;
};

function validHour(row: unknown): row is Hour {
  if (!Array.isArray(row) || row.length !== 3 || !row.every(Number.isFinite)) return false;
  const [temperature, probability, code] = row;
  return temperature >= -40 && temperature <= 60 && probability >= 0 && probability <= 100
    && Number.isInteger(code) && !conditionForCode(code).startsWith("Weather code");
}

export function parseForecast(
  nightArea: LondonNightAreaSlug, hourly: unknown, sourceUrl: string, fetchedAt: number,
): AreaForecast | null {
  if (!hourly || typeof hourly !== "object") return null;
  const { time, apparent_temperature, precipitation_probability, weather_code } = hourly as Record<string, unknown>;
  if (!Array.isArray(time) || !Array.isArray(apparent_temperature)
    || !Array.isArray(precipitation_probability) || !Array.isArray(weather_code)
    || time.length !== FORECAST_POINTS) return null;
  const firstHour = Math.floor(fetchedAt / HOUR) * HOUR;
  const hours: Hour[] = [];
  for (let i = 0; i < time.length; i++) {
    if (time[i] !== new Date(firstHour + i * HOUR).toISOString().slice(0, 16)) return null;
    const row: unknown = [apparent_temperature[i], precipitation_probability[i], weather_code[i]];
    if (!validHour(row)) return null;
    hours.push(row);
  }
  return { nightArea, fetchedAt, firstHour, hours, sourceUrl };
}

export async function cacheForecasts(forecasts: AreaForecast[]): Promise<number> {
  // The SDK may resolve a failed write. Count only this run's readable entries.
  const results = await Promise.allSettled(forecasts.map(async (forecast) => {
    await cache.set(forecast.nightArea, forecast, { ttl: MAX_AGE / 1000 });
    const stored = await cache.get(forecast.nightArea) as AreaForecast | null;
    return stored?.nightArea === forecast.nightArea && stored.fetchedAt === forecast.fetchedAt;
  }));
  return results.filter((result) => result.status === "fulfilled" && result.value).length;
}

export async function forecastForPlan(
  nightArea: NightAreaSlug, now: number, window: { startsAt: string; endsAt: string },
): Promise<PlanningForecast | null> {
  const start = Date.parse(window.startsAt);
  const end = Date.parse(window.endsAt);
  if (!coordsForNightArea(nightArea) || !(now <= start && start < end && end <= now + WEEK * HOUR)) return null;
  const forecast = await cache.get(nightArea).catch(() => null) as AreaForecast | null;
  if (!forecast || forecast.nightArea !== nightArea || !Number.isFinite(forecast.fetchedAt)
    || forecast.fetchedAt > now || now - forecast.fetchedAt >= MAX_AGE
    || forecast.firstHour !== Math.floor(forecast.fetchedAt / HOUR) * HOUR
    || !Array.isArray(forecast.hours) || forecast.hours.length !== FORECAST_POINTS
    || typeof forecast.sourceUrl !== "string" || !forecast.sourceUrl.startsWith("https://api.open-meteo.com/v1/forecast?")) return null;

  const first = Math.floor((start - forecast.firstHour) / HOUR);
  const last = Math.ceil((end - forecast.firstHour) / HOUR);
  if (first < 0 || last >= forecast.hours.length) return null;
  // A dry garden recommendation must hold for every hour of the outing.
  const kinds = new Set<PlanningForecast["kind"]>();
  for (let i = first; i < last; i++) {
    const hour = forecast.hours[i];
    const next = forecast.hours[i + 1];
    if (!validHour(hour) || !validHour(next)) return null;
    // Rain probability and rain codes apply to the hour ending at the timestamp.
    kinds.add(weatherKind({
      feelsLikeC: hour[0], precipitationProbabilityPct: next[1], condition: conditionForCode(next[2]),
    }));
  }
  const kind = (["rainy", "cold", "mild", "warm-dry"] as const).find((value) => kinds.has(value));
  if (!kind) return null;
  return {
    kind,
    condition: ({ rainy: "rain possible", cold: "cold", mild: "mixed or mild", "warm-dry": "warm and dry" })[kind],
    nightArea, fetchedAt: new Date(forecast.fetchedAt).toISOString(),
    validFrom: window.startsAt, validUntil: window.endsAt,
    source: { publisher: "Open-Meteo", sourceUrl: forecast.sourceUrl },
  };
}
