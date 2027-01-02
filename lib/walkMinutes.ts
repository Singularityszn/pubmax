// Average human walking pace. 4.8 km/h is the standard "brisk adult walking
// speed" figure (~3 mph) used by transport planning guidance (e.g. UK DfT
// walking-time assumptions) — a reasonable, defensible default for a straight-
// line estimate that's already generous to the walker (real pavement routes
// are longer than straight-line, so this under-estimates time a little; we
// label it "straight-line" rather than pretend otherwise).
export const WALK_KMH = 4.8;

export const LONGEST_SHOWN_WALK_MINUTES = 60;

/**
 * The "walkable right now" ring, about 12 minutes on foot. It lives here and not with the near-me
 * ranking, because the map needs the distance before it needs the ranking.
 */
export const WALKABLE_RADIUS_KM = 1;

/** A pub farther away than this is never called near. */
export const LONGEST_SHOWN_WALK_KM = (WALK_KMH * LONGEST_SHOWN_WALK_MINUTES) / 60;

/**
 * Whole walking minutes for a straight-line distance at the shared pace.
 *
 * A real positive walk never reads 0 minutes. The empty case is the one
 * difference last-train still needs: a missing distance there is 0 so the
 * leave-by clock does not invent a walk, while near-me and tonight print 1
 * so a co-located pub never reads "0 min".
 */
export function walkMinutesFromKm(km: number, emptyMinutes = 1): number {
  if (!Number.isFinite(km) || km <= 0) return emptyMinutes;
  return Math.max(1, Math.round((km / WALK_KMH) * 60));
}

// Cheap "runner" toggle (story 25 nicety): a steady easy-run pace. One extra
// constant, no new distance math — the same leg distances, a different pace.
const RUN_KMH = 9;

export type RoutePace = "walk" | "run";

/** A stop on a route. A generated plan has already timed the walk into it. */
export type TimedStop = { walkMinutesFromPrevious?: number };

/** Minutes for the walk into `stop`: the plan's own figure, so the map and the plan card agree. */
export function walkMinutesInto(stop: TimedStop | undefined, km: number, pace: RoutePace = "walk"): number {
  const timed = pace === "walk" ? stop?.walkMinutesFromPrevious : undefined;
  return timed ?? legMinutes(km, pace);
}

function paceKmh(pace: RoutePace): number {
  return pace === "run" ? RUN_KMH : WALK_KMH;
}

// Minutes to cover `km` at `pace`, rounded UP to the next whole minute so a
// leg never reads as "0 min walk" — even a very short hop costs a minute of
// actually getting up and walking it.
export function legMinutes(km: number, pace: RoutePace = "walk"): number {
  if (!(km > 0)) return 0;
  const hours = km / paceKmh(pace);
  return Math.max(1, Math.ceil(hours * 60));
}
