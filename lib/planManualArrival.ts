import { getCity, type CityId } from "@/lib/cities";
import { MAX_PLAN_STOP_COUNT } from "@/lib/planStopCount";
import { appendMapPubToManualDraft, planDraftCityId, type StoredPlanDraft } from "@/lib/planDraft";
import {
  clearPlanningIntent,
  readPlanningIntent,
  type PlanningIntentStorage,
  type PlanningIntentV1,
} from "@/lib/planningIntent";
import { seedProvisionalStop1, UNRESOLVED_ACCEPTED_VENUE_NAME } from "@/lib/planComposerHandoff";

/** The record a surface already fetched for the arriving pub. Its name is printed only for that id. */
type ArrivedPub = { id: string; name: string } | null | undefined;

type ArrivalHandoff = {
  heldVenueId: string | null;
  acceptedAnchor: { source: string; cityId: CityId | null } | null;
} | null;

export function resolvePlanManualArrival(input: {
  requested: boolean;
  planningIntent: PlanningIntentV1 | null;
  recoveredDraft: StoredPlanDraft | null;
  recoveredRoute?: { stops: readonly { venueId: string }[]; unedited: boolean } | null;
  handoff: ArrivalHandoff;
  arrivedPub?: ArrivedPub;
}) {
  const intent = input.requested && input.planningIntent?.source === "map-search"
    ? input.planningIntent : null;
  // The address keeps `build=1` after the pub is used. A route built from that pub
  // still carries its map anchor, so a reload must not read it as a new arrival.
  const arrivalSpent = Boolean(input.recoveredRoute?.unedited)
    || Boolean(input.recoveredRoute && input.recoveredDraft?.entryMode !== "manual");
  const currentStops = arrivalSpent ? input.recoveredRoute?.stops : input.recoveredDraft?.stops;
  const repeatedNotice = intent && input.recoveredRoute && currentStops?.some((stop) => stop.venueId === intent.acceptedVenueId)
    ? "That pub is already on your plan. Nothing changed." : null;
  if (intent && arrivalSpent && repeatedNotice) return {
    active: false, acceptedVenueId: null, cityId: null, draft: input.recoveredDraft, intent: null, rejectedIntent: intent, rejectedVenueId: intent.acceptedVenueId,
    notice: repeatedNotice,
  };
  const handoffMapArrival = input.requested && !arrivalSpent && input.handoff?.acceptedAnchor?.source === "map-search"
    ? input.handoff : null;
  const acceptedVenueId = intent?.acceptedVenueId ?? input.handoff?.heldVenueId ?? null;
  const cityId = intent?.cityId ?? handoffMapArrival?.acceptedAnchor?.cityId ?? null;
  const draftCityId = planDraftCityId(input.recoveredDraft);
  const crossCityDraft = Boolean(
    input.recoveredDraft?.stops.length
    && draftCityId
    && cityId
    && draftCityId !== cityId,
  );
  if (crossCityDraft) {
    const arrivalCity = cityId ? getCity(cityId).displayName : "another city";
    const draftCity = draftCityId ? getCity(draftCityId).displayName : "your city";
    return {
      active: false, acceptedVenueId: null, cityId: null, draft: input.recoveredDraft, intent: null, rejectedIntent: intent, rejectedVenueId: acceptedVenueId,
      notice: `That pub is in ${arrivalCity}, a different city, so it wasn’t added. Your plan stays in ${draftCity}.`,
    };
  }
  const active = Boolean(input.requested && acceptedVenueId && cityId && (intent || handoffMapArrival));
  const draft = input.recoveredDraft && active && acceptedVenueId && cityId
    ? appendMapPubToManualDraft(input.recoveredDraft, {
      venueId: acceptedVenueId,
      venueName: input.arrivedPub?.id === acceptedVenueId ? input.arrivedPub.name.trim() : "",
      cityId,
    })
    : input.recoveredDraft;
  if (active && draft && draft.stops.length >= MAX_PLAN_STOP_COUNT
    && !draft.stops.some((stop) => stop.venueId === acceptedVenueId)) {
    return {
      active: false, acceptedVenueId: null, cityId: null, draft, intent: null, rejectedIntent: intent, rejectedVenueId: acceptedVenueId,
      notice: `Your plan already has ${MAX_PLAN_STOP_COUNT} stops. Remove one before adding this pub.`,
    };
  }
  return { active, acceptedVenueId, cityId, draft, intent, rejectedIntent: null, rejectedVenueId: repeatedNotice && acceptedVenueId, notice: repeatedNotice };
}

export function consumePlanManualArrivalIntent(
  intent: PlanningIntentV1 | null,
  storage: PlanningIntentStorage | null,
): boolean {
  if (!intent || !storage) return false;
  const current = readPlanningIntent({ storage, cleanupInvalid: false });
  if (current?.source !== "map-search"
    || current.cityId !== intent.cityId
    || current.acceptedVenueId !== intent.acceptedVenueId
    || current.acceptedAt !== intent.acceptedAt) return false;
  clearPlanningIntent({ storage });
  return true;
}

export function initialPlanManualArrivalStops<TStop extends {
  key: number;
  venueId: string;
  venueName: string;
  alternatives: unknown[];
}>(input: {
  routeStops: TStop[] | null;
  recoveredDraft: StoredPlanDraft | null;
  arrival: ReturnType<typeof resolvePlanManualArrival>;
  arrivedPub?: ArrivedPub;
}): Array<TStop | ({ key: number; venueId: string; venueName: string; alternatives: never[] })> {
  const draft = input.arrival.active ? input.arrival.draft : input.recoveredDraft;
  const stops = draft?.stops.map((stop) => ({ ...stop, alternatives: [] as never[] })) ?? [];
  // The draft holds only ids and names, so an arrival that adds no pub keeps the route's own stops.
  const sameStops = stops.length === input.routeStops?.length && stops.every((stop, index) => stop.venueId === input.routeStops?.[index]?.venueId);
  if ((!input.arrival.active || sameStops) && input.routeStops?.length) return input.routeStops;
  if (stops.length) return stops;
  const provisional = seedProvisionalStop1({
    acceptedVenueId: input.arrival.acceptedVenueId,
    venues: input.arrivedPub ? [input.arrivedPub] : null,
    recoveredRouteStops: input.routeStops,
    recoveredPlanStops: stops,
  });
  return provisional ? [provisional] : [];
}

/**
 * The city's pub list names the stops that wait for a name. A stop waits when it shows no name, or
 * when the arrival's own record named it: the list then decides. Outside a map arrival only the held
 * pub may take a name. Returns the same array when nothing changed.
 */
export function namePlanStopsFromPubList<TStop extends { venueId: string; venueName: string }>(input: {
  stops: TStop[];
  venues: readonly { id: string; name: string }[];
  arrivedPub?: ArrivedPub;
  manualMapArrival: boolean;
  heldVenueId: string | null;
}): TStop[] {
  let changed = false;
  const next = input.stops.map((stop) => {
    const arrivalNamed = input.arrivedPub?.id === stop.venueId && input.arrivedPub.name.trim() === stop.venueName;
    if (stop.venueName !== UNRESOLVED_ACCEPTED_VENUE_NAME && !arrivalNamed) return stop;
    if (!input.manualMapArrival && stop.venueId !== input.heldVenueId) return stop;
    const match = input.venues.find((venue) => venue.id === stop.venueId);
    if (!match || match.name === stop.venueName) return stop;
    changed = true;
    return { ...stop, venueName: match.name };
  });
  return changed ? next : input.stops;
}
