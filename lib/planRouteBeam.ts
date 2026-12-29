import { priceEvidenceUsableForCeiling } from "@/lib/planRouteEvidence";
import type { GroundedPlanRouteCandidate } from "@/lib/planRouteOptimizer";

/** The hard rules a route prefix must keep while the beam extends it. */
export type PlanRouteBeamRules<T> = {
  target: number;
  width: number;
  budgetLimitPence: number | null;
  oneStopPerOperator: boolean;
  maxLegKm: number;
  maxWalkKm: number;
  walkKm: (left: GroundedPlanRouteCandidate<T>, right: GroundedPlanRouteCandidate<T>) => number;
};

type Prefix<T> = {
  route: GroundedPlanRouteCandidate<T>[];
  score: number;
  distance: number;
  pence: number;
  operators: ReadonlySet<string>;
  key?: string;
};

type Extension<T> = Omit<Prefix<T>, "route" | "operators"> & {
  parent: Prefix<T>;
  candidate: GroundedPlanRouteCandidate<T>;
};

function prefixKey<T>(prefix: Prefix<T>): string {
  prefix.key ??= prefix.route.map((candidate) => candidate.venueId).join("|");
  return prefix.key;
}

function extensionKey<T>(extension: Extension<T>): string {
  extension.key ??= `${prefixKey(extension.parent)}|${extension.candidate.venueId}`;
  return extension.key;
}

// Keep every tie for the last place. Only these contenders need the full
// ordering by score, distance and venue ids.
function contenders<T>(extensions: Extension<T>[], width: number): Extension<T>[] {
  if (extensions.length <= width) return extensions;
  const firstScore = extensions[0]!.score;
  if (extensions.every((entry) => entry.score === firstScore)) return extensions;
  const scores = Float64Array.from(extensions, (entry) => entry.score).sort();
  const cutoff = scores[scores.length - width]!;
  if (scores[0] === cutoff || Number.isNaN(scores.at(-1))) return extensions;
  return extensions.filter((entry) => entry.score >= cutoff);
}

/**
 * Grow routes from one-stop seeds, one pub at a time, keeping the best
 * `width` prefixes by score, then walk, then venue ids. Each prefix carries
 * its walk, spend and operators, so an extension checks only its new leg and
 * pub, and only a kept extension copies its route. Returns the kept routes at
 * the target length; the caller still evaluates every hard rule on each.
 */
export function beamRoutePrefixes<T>(
  seeds: readonly GroundedPlanRouteCandidate<T>[],
  additions: readonly GroundedPlanRouteCandidate<T>[],
  rules: PlanRouteBeamRules<T>,
): GroundedPlanRouteCandidate<T>[][] {
  // The cheapest-route search uses a ceiling high enough to admit every
  // priced route. Skip spend checks only if even the dearest pint fits at every stop.
  const limit = rules.budgetLimitPence;
  const budget = limit !== null && [...seeds, ...additions].every(({ price }) =>
    priceEvidenceUsableForCeiling(price) && price.pence! * rules.target <= limit)
    ? null : limit;
  const cheapest = budget === null ? [] : [...additions]
    .sort((left, right) => left.price.pence! - right.price.pence!);
  let beam: Prefix<T>[] = seeds.flatMap((seed) => budget !== null && !priceEvidenceUsableForCeiling(seed.price) ? [] : [{
    route: [seed],
    score: seed.score,
    distance: 0,
    pence: budget === null ? 0 : seed.price.pence!,
    operators: new Set(seed.operator ? [seed.operator] : []),
  }]);
  while (beam[0] && beam[0].route.length < rules.target) {
    const next: Extension<T>[] = [];
    for (const parent of beam) {
      const used = new Set(parent.route.map((candidate) => candidate.venueId));
      const last = parent.route.at(-1)!;
      for (const candidate of additions) {
        if (used.has(candidate.venueId)) continue;
        if (rules.oneStopPerOperator && candidate.operator && parent.operators.has(candidate.operator)) continue;
        if (budget !== null && !priceEvidenceUsableForCeiling(candidate.price)) continue;
        const pence = budget === null ? 0 : parent.pence + candidate.price.pence!;
        if (budget !== null && pence > budget) continue;
        const leg = rules.walkKm(last, candidate);
        if (leg > rules.maxLegKm) continue;
        const distance = parent.distance + leg;
        if (distance > rules.maxWalkKm) continue;
        if (budget !== null) {
          // Do not spend the beam on prefixes that cannot afford even the
          // cheapest unused pubs. This is only a lower bound: other hard
          // constraints still run when the complete route is evaluated.
          let remaining = rules.target - parent.route.length - 1;
          let minimumTotal = pence;
          for (const addition of cheapest) {
            if (remaining === 0) break;
            if (used.has(addition.venueId) || addition.venueId === candidate.venueId) continue;
            minimumTotal += addition.price.pence!;
            remaining -= 1;
          }
          if (remaining > 0 || minimumTotal > budget) continue;
        }
        next.push({ parent, candidate, score: parent.score + candidate.score, distance, pence });
      }
    }
    const ranked = contenders(next, rules.width).sort((left, right) => right.score - left.score
      || left.distance - right.distance
      || extensionKey(left).localeCompare(extensionKey(right), "en-GB"));
    beam = ranked.slice(0, rules.width).map(({ parent, candidate, score, distance, pence, key }) => ({
      route: [...parent.route, candidate],
      score,
      distance,
      pence,
      operators: candidate.operator ? new Set([...parent.operators, candidate.operator]) : parent.operators,
      key,
    }));
  }
  return beam.map((prefix) => prefix.route);
}
