/**
 * What a plan card in a chat may show beyond the anonymous preview.
 *
 * A message is not a capability, so the card's own data never names a stop
 * (components/messages/MessageEventCard.tsx). The reader's OWN read of
 * /api/plans/<id> decides: a member gets the plan state, everyone else gets the
 * preview. This turns a member's plan state into the card, and anything else
 * into null, so the card falls back to the preview.
 */

import { formatPence } from "@/lib/formatGbp";
import type { PlanState } from "@/lib/plan";
import { planUsesPintPrices } from "@/lib/planGenerationDto";
import { cleanSelectedDrinkPriceEvidence } from "@/lib/planSelectedDrinkPriceEvidence";
import type { PlanDrink } from "@/lib/planDrinkServing";
import { planStopDrinkPence, savedPlanDrink, type PlanStopListedPint } from "@/lib/planStopDrinkPrice";
import { planStopsAhead, type PlanNight } from "@/lib/planStopsAhead";

type MessagePlanStop = { name: string; price: string | null; closure: string | null };

export type MessagePlanDetail = {
  title: string;
  stops: MessagePlanStop[];
  /** "£13.25", a pint at every stop that is open, only when the plan holds a price for each of them. */
  perHead: string | null;
  /** The people who joined, oldest first, without the names left out. */
  joined: string[];
};

/** Quick replies under a chat. Words a drinker sends on the way, nothing more. */
export const MESSAGE_QUICK_REPLIES = ["On my way", "Running 10 late", "Who’s at the pub?"] as const;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** The price the plan page shows for the stop, else null. Never a guess. */
function stopPence(stop: Record<string, unknown>, drink: PlanDrink): number | null {
  const pence = planStopDrinkPence({
    selectedDrinkPriceEvidence: cleanSelectedDrinkPriceEvidence(stop.selectedDrinkPriceEvidence),
    listedPint: record(stop.listedPint) as PlanStopListedPint | null,
  }, drink);
  return typeof pence === "number" && Number.isSafeInteger(pence) && pence > 0 ? pence : null;
}

/** `leaveOut` names people the reader already knows are in: the host in a chat, the reader on Tonight. */
export function messagePlanDetail(body: unknown, leaveOut: readonly string[]): MessagePlanDetail | null {
  const state = record(body);
  const plan = record(state?.plan);
  if (!state || !plan || !Array.isArray(state.stops)) return null;
  const title = text(plan.title);
  if (!title) return null;
  const drink = savedPlanDrink({ context: record(state.context), plan } as PlanState);
  const stops = planStopsAhead({
    plan: { startTime: text(plan.startTime), status: plan.status as PlanNight["plan"]["status"] },
    actions: Array.isArray(state.actions) ? state.actions.filter(record) : null,
    ending: state.ending,
  }, state.stops
    .map(record)
    .filter((stop): stop is Record<string, unknown> => Boolean(stop) && Boolean(text(stop?.venueName)) && typeof stop?.position === "number")
    .map((stop) => ({ venueId: text(stop.venueId), position: stop.position as number, name: text(stop.venueName), pence: stopPence(stop, drink) })));
  const open = stops.filter((stop) => !stop.closure);
  const priced = planUsesPintPrices(drink) && open.length > 0 && open.every((stop) => stop.pence !== null);
  const seen = new Set(leaveOut.map((name) => name.trim().toLocaleLowerCase("en-GB")).filter(Boolean));
  const joined = (Array.isArray(state.crew) ? state.crew : [])
    .map(record)
    .filter((member): member is Record<string, unknown> => Boolean(member) && Boolean(text(member?.name)))
    .sort((a, b) => text(a.joinedAt).localeCompare(text(b.joinedAt)))
    .map((member) => text(member.name))
    .filter((name) => {
      const key = name.toLocaleLowerCase("en-GB");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  return {
    title,
    stops: stops.map(({ name, pence, closure }) => ({ name, price: pence === null || closure ? null : formatPence(pence), closure })),
    perHead: priced ? formatPence(open.reduce((sum, stop) => sum + (stop.pence ?? 0), 0)) : null,
    joined,
  };
}

/** "Sam is in", "Sam and Alex are in", "Sam, Alex and 2 more are in". Null for nobody. */
export function planJoinedLine(names: readonly string[]): string | null {
  if (names.length === 0) return null;
  if (names.length === 1) return `${names[0]} is in`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are in`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} more are in`;
}
