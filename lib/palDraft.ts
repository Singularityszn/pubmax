// The Pub Pal's draft crawl on screen: its stops, a swap of one stop, and Undo.
// Pure: no storage, no fetch, no clock. The server chooses every pub
// (lib/ask/palDraftSwap.server.ts); nothing here adds one.

import type { AskDraftProposal, AskDraftRoute, AskDraftStop, AskProposal } from "@/lib/ask/types";
import { isRecord } from "@/lib/isRecord";
import type { PalCard } from "@/lib/palChat";
import { MAX_PLAN_STOP_COUNT } from "@/lib/planStopCount";

const MAX_UNDO = 6;
/** The most pubs a swap may be told to leave out. The route refuses more. */
export const MAX_DRAFT_SHOWN = 40;

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const amount = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;

function stopFrom(value: unknown): AskDraftStop | null {
  if (!isRecord(value) || !text(value.venueId) || !text(value.name)) return null;
  const priceGbp = amount(value.priceGbp);
  const priceKind = value.priceKind === "recorded" || value.priceKind === "estimate" ? value.priceKind : null;
  return {
    venueId: text(value.venueId),
    name: text(value.name),
    area: text(value.area),
    note: text(value.note),
    priceGbp: priceKind ? priceGbp : null,
    priceKind: priceGbp === null ? null : priceKind,
    drink: text(value.drink) || null,
    walkMinutes: amount(value.walkMinutes),
  };
}

/** The route in an untrusted body. Stop facts count only when they match the ids in order. */
function routeFrom(record: Record<string, unknown>): AskDraftRoute {
  const stopIds = strings(record.stopIds);
  const stops = Array.isArray(record.stops) ? record.stops.map(stopFrom) : [];
  const matched = stops.length === stopIds.length && stops.length > 0
    && stops.every((stop, index) => stop?.venueId === stopIds[index]);
  return {
    stopIds,
    stopNames: strings(record.stopNames),
    ...(matched ? { stops: stops as AskDraftStop[] } : {}),
    ...(text(record.planArea) ? { planArea: text(record.planArea) } : {}),
  };
}

export function palDraftFieldsFrom(record: Record<string, unknown>): Omit<AskDraftProposal, "id" | "kind" | "label" | "query"> {
  const pintLimitGbp = amount(record.pintLimitGbp);
  const routeBudgetPence = amount(record.routeBudgetPence);
  const history = Array.isArray(record.history)
    ? record.history.filter(isRecord).map(routeFrom).filter((route) => route.stopIds.length > 0).slice(-MAX_UNDO)
    : [];
  const shownIds = strings(record.shownIds).slice(-MAX_DRAFT_SHOWN);
  return {
    ...routeFrom(record),
    ...(pintLimitGbp !== null ? { pintLimitGbp } : {}),
    ...(routeBudgetPence !== null && Number.isSafeInteger(routeBudgetPence) ? { routeBudgetPence } : {}),
    ...(record.showPints === false ? { showPints: false } : {}),
    ...(text(record.beerId) ? { beerId: text(record.beerId) } : {}),
    ...(history.length ? { history } : {}),
    ...(shownIds.length ? { shownIds } : {}),
  };
}

const routeOf = ({ stopIds, stopNames, stops, planArea }: AskDraftRoute): AskDraftRoute => ({ stopIds, stopNames, stops, planArea });

/** The stops to draw. A draft sent without stop facts is drawn from its own cards. */
export function palDraftStops(draft: AskDraftRoute, cards: readonly PalCard[]): AskDraftStop[] {
  return draft.stops ?? draft.stopIds.map((venueId, index) => {
    const card = cards.find((row) => row.venueId === venueId);
    return {
      venueId,
      name: draft.stopNames[index] ?? card?.title ?? "Pub",
      area: card?.place ?? "",
      note: "",
      priceGbp: card?.price ?? null,
      priceKind: card?.price ? "recorded" : null,
      drink: null,
      walkMinutes: null,
    };
  });
}

/** A card that only repeats a stop the draft already shows. */
export function isPalDraftStopCard(card: PalCard): boolean {
  return card.key === card.venueId && /^Stop \d+: /.test(card.note);
}

const DRAFT_LINE = "Here's a route. Swap any stop you don't want.";

/** What the Pal says above a draft. The list under it names the pubs, so the sentence does not. */
export function palDraftMessage(message: string, proposals: readonly AskProposal[]): string {
  return proposals.filter(isPalDraft).reduce(
    (line, draft) => line.replace(palDraftHint(draft.stopNames), DRAFT_LINE),
    // Chats saved before the wording changed keep the older line.
    message.replace(/^Proposed draft: .*?\. Open in Plan to (?:check the route|keep these pubs)\./, DRAFT_LINE),
  );
}

/** The spoken form of a draft, for an answer with no list under it. */
export function palDraftHint(stopNames: readonly string[]): string {
  return `${stopNames.join(" \u2192 ")}. Open in Plan to check and save it.`;
}

/** Take the server's new route, keeping the old one for Undo. Null when it is not a swap of that one stop. */
export function swapPalDraft(draft: AskDraftProposal, next: AskDraftRoute, stopIndex: number): AskDraftProposal | null {
  const sameElsewhere = next.stopIds.length === draft.stopIds.length
    && next.stopIds.every((id, index) => (id === draft.stopIds[index]) !== (index === stopIndex));
  if (!sameElsewhere || next.stopNames.length !== next.stopIds.length) return null;
  // The server gives a reason only for the new stop, so the others keep theirs.
  const stops = next.stops?.map((stop, index) => (index === stopIndex ? stop : { ...stop, note: draft.stops?.[index]?.note ?? "" }));
  return {
    ...draft,
    ...routeOf(next),
    stops,
    history: [...(draft.history ?? []), routeOf(draft)].slice(-MAX_UNDO),
    shownIds: [...new Set([...(draft.shownIds ?? []), ...draft.stopIds, ...next.stopIds])].slice(-MAX_DRAFT_SHOWN),
  };
}

export function undoPalDraft(draft: AskDraftProposal): AskDraftProposal | null {
  const previous = draft.history?.at(-1);
  return previous ? { ...draft, ...routeOf(previous), history: draft.history!.slice(0, -1) } : null;
}

export type PalDraftSummary = {
  /** One pint at every stop, or null while any stop has no price. */
  pintsGbp: number | null;
  unpriced: number;
  walkMinutes: number | null;
  overLimit: number;
};

export function palDraftSummary(stops: readonly AskDraftStop[], pintLimitGbp?: number): PalDraftSummary {
  const prices = stops.flatMap((stop) => (stop.priceGbp === null ? [] : [stop.priceGbp]));
  const legs = stops.slice(1).map((stop) => stop.walkMinutes);
  return {
    pintsGbp: prices.length === stops.length ? Math.round(prices.reduce((sum, price) => sum + price, 0) * 100) / 100 : null,
    unpriced: stops.length - prices.length,
    walkMinutes: legs.every((leg) => leg !== null) ? legs.reduce<number>((sum, leg) => sum + (leg ?? 0), 0) : null,
    overLimit: pintLimitGbp === undefined ? 0 : prices.filter((price) => price > pintLimitGbp).length,
  };
}

export function isPalDraft(proposal: AskProposal): proposal is AskDraftProposal {
  return proposal.kind === "draft_plan";
}

export type PalDraftSwapRequest = { stopIds: string[]; stopIndex: number; avoidIds: string[] };

const VENUE_ID = /^[A-Za-z0-9:_-]{1,128}$/;

/** The swap in a request body: undefined when there is none, null when it is malformed. */
export function palDraftSwapFrom(value: unknown): PalDraftSwapRequest | null | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) return null;
  const { stopIds, stopIndex, avoidIds = [] } = value;
  const ids = (list: unknown, max: number): list is string[] =>
    Array.isArray(list) && list.length <= max && list.every((id) => typeof id === "string" && VENUE_ID.test(id));
  if (!ids(stopIds, MAX_PLAN_STOP_COUNT) || stopIds.length < 2 || new Set(stopIds).size !== stopIds.length) return null;
  if (!ids(avoidIds, MAX_DRAFT_SHOWN)) return null;
  if (typeof stopIndex !== "number" || !Number.isInteger(stopIndex) || stopIndex < 0 || stopIndex >= stopIds.length) return null;
  return { stopIds, stopIndex, avoidIds };
}
