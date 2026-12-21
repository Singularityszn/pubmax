import { DEFAULT_CITY_ID, getCity, pointInCityBounds, type CityId } from "@/lib/cities";
import { loadConciergeVenues } from "@/lib/concierge/venues.server";
import type { ConciergeVenue } from "@/lib/concierge/rank";
import {
  getNightArea,
  nearestNightAreaForViewport,
  type NightAreaSlug,
} from "@/lib/nightAreas";
import { latestWeatherForArea } from "@/lib/weatherSnapshots";
import { loadFreshWeatherSnapshot } from "@/lib/weatherFreshness.server";
import { evaluateDrinkWeather } from "@/lib/drinkWeather";
import { observationFacts } from "@/lib/weatherObservationCopy";
import {
  lensVenuePredicate,
  londonMonth,
  summariseTonightConditions,
  tallyLensMatches,
  type TonightConditionsSummary,
  type VenueLensTally,
} from "@/lib/tonightConditions";
import weatherSnapshot from "@/public/data/weather/latest.json";

const DEFAULT_AREA: NightAreaSlug = "piccadilly-soho";

export type ResolveConditionsOptions = {
  point: [number, number] | null;
  now: Date;
  snapshot?: unknown;
  loadVenues?: (cityId: CityId) => Promise<ConciergeVenue[]>;
};

export async function resolveTonightConditions(
  options: ResolveConditionsOptions,
): Promise<TonightConditionsSummary | null> {
  const { point, now } = options;
  // The weather feed covers London only. Another city gets no reading, never London's.
  if (point && !pointInCityBounds(point[1], point[0], getCity(DEFAULT_CITY_ID))) return null;
  // The read Today makes: the cached reading when it is recent, else one live
  // top-up, else the cached or committed one. Two loaders gave two forecasts.
  const snapshot = options.snapshot ?? (await loadFreshWeatherSnapshot({ now })) ?? weatherSnapshot;
  const loadVenues = options.loadVenues ?? loadConciergeVenues;
  const area = point
    ? nearestNightAreaForViewport(DEFAULT_CITY_ID, point)
    : getNightArea(DEFAULT_AREA);
  if (!area) return null;

  const read = latestWeatherForArea(snapshot, area.slug, now.getTime());
  if (!read) return null;
  const { observation, stale } = read;
  const weather = {
    tempC: observation.feelsLikeC,
    precipitationProbabilityPct: observation.precipitationProbabilityPct,
  };
  const facts = observationFacts({ observation, nightArea: area.slug, now, stale });
  const verdict = stale
    ? null
    : evaluateDrinkWeather({
        tempC: weather.tempC,
        precipitationProbabilityPct: weather.precipitationProbabilityPct,
        month: londonMonth(now),
        isDay: facts.isDay,
      });

  let tally: VenueLensTally = null;
  if (verdict && point && lensVenuePredicate(verdict.venueLens)) {
    try {
      const venues = await loadVenues(DEFAULT_CITY_ID);
      tally = tallyLensMatches(venues, verdict.venueLens, point);
    } catch {
      tally = null;
    }
  }
  // Sun Chaser's cloud half reads the feed's own word, and only a fresh one.
  return { ...summariseTonightConditions({ weather, facts, now, tally }), skyCondition: stale ? null : observation.condition, skyObservedAt: stale ? null : observation.observedAt };
}
