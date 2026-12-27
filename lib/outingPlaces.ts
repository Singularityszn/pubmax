import type { DiaryEntry } from "@/lib/diary";
import type { GroupPrefsOverlap } from "@/lib/groupPrefs";
import type { PalVisited } from "@/lib/palTaste.server";
import { PLAN_SHORTLIST_MAX } from "@/lib/planShortlist";
import type { PlanVenueOption } from "@/lib/planVenueOptions";
import type { SavedPubDTO } from "@/lib/savedPubs";
import type { SocialPubRankingEntry } from "@/lib/socialPubRankings";
import { normalizeSearchText } from "@/lib/textSlug";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import type { Wanted } from "@/lib/wanted";

type Place = Pick<SavedPubDTO, "venueId" | "venueName">;
type Visit = Pick<DiaryEntry, "id" | "visitedOn" | "venueId" | "venueName">;
type RecordForPlace = Place & { saved: boolean; visits: Array<Pick<Visit, "id" | "visitedOn">>; rank: number | null };

/** Inputs belong to one viewer. Project fields explicitly so diary notes cannot become vote text. */
export function collectPlaces(
  saved: readonly Place[], visits: readonly Visit[],
  ranks: readonly Pick<SocialPubRankingEntry, "venueId" | "venueName" | "place">[],
  wanted: readonly Pick<Wanted, "id" | "status" | "venueId" | "venueName">[],
) {
  const places = new Map<string, RecordForPlace>();
  function record({ venueId, venueName }: Place) {
    const row: RecordForPlace = places.get(venueId) ?? { venueId, venueName, saved: false, visits: [], rank: null };
    places.set(venueId, row);
    return row;
  }
  const pending: string[] = [];
  for (const pub of saved) if (pub.venueId) record(pub).saved = true;
  for (const item of wanted) {
    if (item.status !== "open") continue;
    if (item.venueId) record(item).saved = true;
    else pending.push(item.id);
  }
  const seen = new Set<string>();
  for (const visit of visits) {
    if (!visit.venueId || seen.has(visit.id)) continue;
    seen.add(visit.id);
    record(visit).visits.push({ id: visit.id, visitedOn: visit.visitedOn });
  }
  for (const { venueId, venueName, place } of ranks) {
    const name = places.get(venueId)?.venueName ?? venueName;
    if (venueId && name) record({ venueId, venueName: name }).rank = place;
  }
  return { places: [...places.values()], pending };
}

export function savedPubVote(places: readonly RecordForPlace[], shareablePubIds: ReadonlySet<string>, choices: readonly string[]) {
  const selected = [...new Set(choices)];
  const saved = new Set(places.filter((p) => p.saved).map((p) => p.venueId));
  if (selected.length < 2 || selected.length > PLAN_SHORTLIST_MAX) return null;
  return selected.every((id) => saved.has(id) && shareablePubIds.has(id) && !isVerifiedClosedVenue(id)) ? selected : null;
}

type DishVisit = Visit & { dish: string; tags: readonly string[] };
export function findDishes(visits: readonly DishVisit[], search: string, venueId?: string) {
  const query = normalizeSearchText(search);
  return visits.filter((visit) => (!venueId || visit.venueId === venueId) &&
    [visit.dish, visit.venueName, ...visit.tags].some((value) => normalizeSearchText(value).includes(query)));
}

type Option = Pick<PlanVenueOption, "id" | "name"> & {
  open: boolean; stepFree?: boolean; zeroProof?: boolean; shelter?: boolean; withinBudget?: boolean;
  journeys: readonly number[]; source: "route" | "walk-estimate";
};

/** Budget and access come from verified options. Return no origins or individual travel times. */
export function meetingChoices(
  options: readonly Option[], needs: GroupPrefsOverlap["hardConstraints"], history: PalVisited, partySize: number,
) {
  if (!Number.isSafeInteger(partySize) || partySize < 1) return [];
  return options.flatMap((pub) => {
    if (!pub.open || isVerifiedClosedVenue(pub.id) || pub.journeys.length !== partySize) return [];
    if (pub.journeys.some((minutes) => !Number.isFinite(minutes) || minutes < 0)) return [];
    if ((needs.accessibilityRequired && !pub.stepFree) || (needs.zeroProofRequired && !pub.zeroProof)
      || (needs.weatherShelterRequired && !pub.shelter) || (needs.budgetBand === "under6" && !pub.withinBudget)) return [];
    return [{
      id: pub.id, longestMinutes: Math.max(...pub.journeys), total: pub.journeys.reduce((a, b) => a + b, 0),
      source: pub.source, familiar: history.kind === "read" && history.venueIds.has(pub.id),
    }];
  }).sort((a, b) => a.longestMinutes - b.longestMinutes || a.total - b.total || Number(b.familiar) - Number(a.familiar))
    .map(({ id, longestMinutes, source, familiar }) => ({ id, longestMinutes, source, familiar }));
}

type DateOption = { id: string; venueId: string; host: string; startsAt: number; visible: boolean; confirmed: boolean };
type SuggestionPrefs = { enabled: boolean; saved: ReadonlySet<string>; muted: ReadonlySet<string>; seen: ReadonlySet<string> };

export function nightSuggestion(events: readonly DateOption[], prefs: SuggestionPrefs, now: number) {
  if (!prefs.enabled) return null;
  const candidates = events.filter((event) => event.confirmed && event.visible && event.startsAt > now
    && prefs.saved.has(event.venueId) && !prefs.muted.has(event.host) && !prefs.seen.has(event.id)
    && !isVerifiedClosedVenue(event.venueId));
  const first = candidates.sort((a, b) => a.startsAt - b.startsAt)[0];
  return first ? { id: first.id, reason: "saved-place" } : null;
}
