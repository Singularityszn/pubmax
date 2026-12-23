import "server-only";

import { withinPlace } from "@/lib/ask/nearestPicks";
import { withoutNearReader } from "@/lib/ask/nearReader";
import { mayNamePub, refinesNearbyList } from "@/lib/ask/readerPlace";
import { requirementContext } from "@/lib/ask/requirementContext.server";
import { venueCard, type AskToolContext } from "@/lib/ask/tools";
import type { AskResponseBody } from "@/lib/ask/types";
import { matchVenueNameWithinQuery } from "@/lib/ask/venueResolution";
import type { ConciergeVenue } from "@/lib/concierge/rank";
import {
  requirementCoverageGaps, requirementKey, requirementLabel, requirementProof, requirementProofLine, requirementScarcityLine,
  unverifiedRequirements, venueRequirementsInText,
} from "@/lib/concierge/requirements";
import { loadConciergeVenues } from "@/lib/concierge/venues.server";
import type { LatLngPoint } from "@/lib/geo";

/** "Cheaper than The Alexandra" still asks for other pubs. */
const OTHER_PUBS_RE = /\b(?:than|like|except|besides|not the)\b/i;

/** The pub a follow-up names. Several pubs share a name, so one near the reader wins. */
export async function namedPubNear(query: string, cityId: AskToolContext["cityId"], near?: LatLngPoint | null): Promise<ConciergeVenue | null> {
  if (OTHER_PUBS_RE.test(query)) return null;
  const venues = await loadConciergeVenues(cityId).catch(() => []);
  return (near ? matchVenueNameWithinQuery(venues.filter((venue) => withinPlace(near, venue)), query) : null)
    ?? matchVenueNameWithinQuery(venues, query);
}

/** "What about The Ashes?" after a near-me ask only looks like a pub, so it is asked as it was typed. */
export async function namesNoPub(query: string, cityId: AskToolContext["cityId"], near?: LatLngPoint | null): Promise<boolean> {
  return mayNamePub(query) && !refinesNearbyList(query) && withoutNearReader(query) === null
    && await namedPubNear(query, cityId, near) === null;
}

/** What the records say about one pub, and plainly when they do not say. */
export async function answerNamedPub(venue: ConciergeVenue, query: string, ctx: AskToolContext): Promise<AskResponseBody> {
  const requirements = venueRequirementsInText(query);
  const context = await requirementContext(requirements, ctx, query);
  const gaps = requirementCoverageGaps(requirements, context);
  const lines = requirements.map((requirement) => {
    if (gaps.includes(requirementKey(requirement))) return requirementScarcityLine({ requirements: [requirement], found: 0, coverageGaps: gaps });
    const proof = requirementProof(venue, requirement, context);
    if (proof) return `${venue.name}: ${requirementProofLine(venue, requirement, proof, context.now)}.`;
    return unverifiedRequirements(venue, [requirement], context)
      ? `${venue.name} has an unchecked tag for ${requirementLabel(requirement)}, which is not proof either way.`
      : `I have no record of ${requirementLabel(requirement)} at ${venue.name}, so I won't guess.`;
  });
  const card = venueCard(venue, "");
  return {
    answer: lines.join(" ") || (/^(?:is|are|does|do|has|have|can|will)\b/i.test(query)
      ? `I can't check that for ${venue.name}. Here is its listing.` : `Here is the listing for ${venue.name}.`),
    cards: [card],
    proposals: [{ id: `open:${venue.id}`.slice(0, 80), kind: "open_venue", label: `Open ${venue.name}`, venueId: venue.id }],
    sources: card.provenance ? [card.provenance] : [],
    status: "ready",
    toolsUsed: ["search_venues"],
  };
}
