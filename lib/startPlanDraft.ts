import type { EventSchedule } from "@/lib/planEventSchedule";
import { currencyForVenueId } from "@/lib/formatGbp";
import { planNightTitle } from "@/lib/planNight";
import { NIGHT_AREAS, type NightAreaSlug } from "@/lib/nightAreas";
import type { CityId } from "@/lib/cities";
import type { DrinkCategory } from "@/lib/drinks";
import { planBeerById } from "@/lib/planDrinkServing";
import { planDraftAcceptsCity, readPlanDraftEnvelope, writePlanDraftEnvelope, type StoredPlanDraft, type TrainCrawl } from "@/lib/planDraft";
import { clearPersistedPlanDrafts, clearPlanIntakeDraft } from "@/lib/planDraftStorage";
import { readPlanIntakeDraftWithMetadata, type PlanIntakeDraft } from "@/lib/planIntake";
import { planInProgress } from "@/lib/planInProgress";
import { readPlanOwnerHold } from "@/lib/planOwnerHold";
import { readPlanRouteDraftEnvelope } from "@/lib/planRouteDraft";
import { MAX_PLAN_STOP_COUNT } from "@/lib/planStopCount";
import { PLANNING_INTENT_STORAGE_KEY } from "@/lib/planStorageKeys";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";

export type PlanDraftStop = { id: string; name: string };

/** Everything an unfinished plan keeps outside the tab's own draft. */
function clearOlderPlanHalves(session: Storage | null): void {
  const local = safeLocalStorage();
  clearPersistedPlanDrafts({ routeDraft: local });
  clearPlanIntakeDraft(local);
  session?.removeItem(PLANNING_INTENT_STORAGE_KEY);
}

/** Puts these pubs in the planner, in order. A plan already started is replaced only when the reader agrees.
 * "withheld": a signed-out owner's plan could not be moved, so nothing is written and /plan says why. */
export function startPlanDraft(
  stops: readonly PlanDraftStop[],
  confirmReplace: () => boolean,
  { cityId, startTime = "", title, eventSchedule, trainCrawl, area, night }: {
    cityId: CityId; startTime?: string; title?: string; eventSchedule?: EventSchedule; trainCrawl?: TrainCrawl; area?: NightAreaSlug | null;
    night?: Pick<StoredPlanDraft, "friendDraftKey" | "explicitNightContext" | "requestIntake">;
  },
): "started" | "kept" | "unsaved" | "withheld" {
  if (readPlanOwnerHold().withheld) return "withheld";
  const session = safeSessionStorage();
  const replacing = planInProgress();
  if (replacing && !confirmReplace()) return "kept";
  const written = writePlanDraftEnvelope({
    title: title?.slice(0, 80).trim() || planNightTitle(startTime, null, stops[0]?.name) || "",
    creatorName: "", startTime, conciergeQuery: "", entryMode: "manual",
    cityId, eventSchedule, trainCrawl, ...night,
    ...(area ? { explicitNightContext: { ...night?.explicitNightContext, nightArea: area } } : {}),
    stops: stops.map((stop, index) => ({ key: index + 1, venueId: stop.id, venueName: stop.name })),
  }, "manual", session);
  if (!written.v2) return "unsaved";
  if (replacing) clearOlderPlanHalves(session);
  return "started";
}

/** The latest answers this device holds. The tab's own copy is missing in a new tab. */
function latestPlanAnswers(tab: ReturnType<typeof readPlanDraftEnvelope>) {
  const saved = readPlanIntakeDraftWithMetadata(safeLocalStorage());
  const draft = tab?.draft;
  return saved && (!draft?.requestIntake || Date.parse(saved.savedAt) > Date.parse(tab?.savedAt ?? ""))
    ? { requestIntake: saved.draft, explicitNightContext: saved.explicitNightContext ?? draft?.explicitNightContext }
    : { requestIntake: draft?.requestIntake, explicitNightContext: draft?.explicitNightContext };
}

const withoutArea = (intake: PlanIntakeDraft): PlanIntakeDraft => ({ ...intake, answers: { ...intake.answers, area: null } });

export type MapPlanCarry =
  | { status: "started" | "withheld" | "unsaved" }
  /** The unfinished plan holds pubs the map does not. `canAdd` says whether both sets fit in one plan. */
  | { status: "asks"; others: PlanDraftStop[]; canAdd: boolean };

/**
 * Puts the pubs picked on the map in the planner, in order. The name, time and
 * people already set there stay. Pubs that only the unfinished plan holds are
 * never dropped without an answer: "add" puts these after them, "replace"
 * leaves them out.
 */
export function carryMapPlan(
  stops: readonly PlanDraftStop[],
  { cityId, drinkCategory, beerId, answer }: {
    cityId: CityId; drinkCategory?: DrinkCategory | null; beerId?: string; answer?: "add" | "replace";
  },
): MapPlanCarry {
  if (readPlanOwnerHold().withheld) return { status: "withheld" };
  const session = safeSessionStorage();
  const tab = readPlanDraftEnvelope(session);
  const held = tab?.draft ?? null;
  const route = held?.stops.length ? null : readPlanRouteDraftEnvelope(safeLocalStorage())?.value ?? null;
  const heldPlan = route?.stops.length ? { stops: route.stops, explicitNightContext: route.nightContext ?? undefined } : held;
  const answers = latestPlanAnswers(tab);
  const picked = new Set(stops.map((stop) => stop.id));
  const others = (heldPlan?.stops ?? []).flatMap(({ venueId, venueName }) =>
    venueId && venueName && !picked.has(venueId) ? [{ id: venueId, name: venueName }] : []);
  const currency = currencyForVenueId(stops[0]?.id ?? "");
  const sameCity = planDraftAcceptsCity(heldPlan, cityId) &&
    others.every(({ id }) => currencyForVenueId(id) === currency);
  const canAdd = sameCity && others.length + stops.length <= MAX_PLAN_STOP_COUNT;
  if (others.length && !answer) return { status: "asks", others, canAdd };
  if (answer === "add" && !canAdd) return { status: "asks", others, canAdd };
  const carried = answer === "add" ? [...others, ...stops] : stops;
  const explicitNightContext = { ...(sameCity ? answers.explicitNightContext : {}) };
  if (drinkCategory) {
    const beer = drinkCategory === "beer" ? planBeerById(beerId) : undefined;
    if (beer || explicitNightContext.drinkCategory !== drinkCategory) delete explicitNightContext.drinkServing;
    explicitNightContext.drinkCategory = drinkCategory;
    explicitNightContext.zeroProof = drinkCategory === "alcohol-free";
    if (beer) explicitNightContext.beerId = beer.id;
    else delete explicitNightContext.beerId;
  }
  const oldTitle = held?.title ?? "";
  const suggested = held && answer === "replace" && oldTitle && (
    oldTitle === planNightTitle(held.startTime, null, held.stops[0]?.venueName) ||
    NIGHT_AREAS.some(({ slug, name }) => oldTitle.endsWith(name) && oldTitle === planNightTitle(held.startTime, slug, undefined))
  );
  const draft = {
    cityId,
    title: suggested ? "" : oldTitle, creatorName: held?.creatorName ?? "", startTime: held?.startTime ?? "", conciergeQuery: "",
    entryMode: "manual" as const,
    ...(answers.requestIntake ? { requestIntake: sameCity ? answers.requestIntake : withoutArea(answers.requestIntake) } : {}),
    ...(held?.trainCrawl ? { trainCrawl: held.trainCrawl } : {}),
    ...(Object.keys(explicitNightContext).length ? { explicitNightContext } : {}),
    stops: carried.map((stop, index) => ({ key: index + 1, venueId: stop.id, venueName: stop.name })),
  };
  // Written before the older halves go, so a full browser keeps the plan it had.
  if (!writePlanDraftEnvelope(draft, "manual", session).v2) return { status: "unsaved" };
  clearOlderPlanHalves(session);
  return { status: "started" };
}
