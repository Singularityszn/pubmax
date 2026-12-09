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

type MessagePlanStop = { name: string; price: string | null };

export type MessagePlanDetail = {
  title: string;
  stops: MessagePlanStop[];
  /** "£13.25", a round of one pint at every stop, only when the plan holds a price for every stop. */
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

/** "£4.20" from a plan's own recorded price for the stop, else null. Never a guess. */
function stopPence(evidence: unknown): number | null {
  const pence = record(evidence)?.pence;
  return typeof pence === "number" && Number.isSafeInteger(pence) && pence > 0 ? pence : null;
}

/** `leaveOut` names people the reader already knows are in: the host in a chat, the reader on Tonight. */
export function messagePlanDetail(body: unknown, leaveOut: readonly string[]): MessagePlanDetail | null {
  const state = record(body);
  const plan = record(state?.plan);
  if (!state || !plan || !Array.isArray(state.stops)) return null;
  const title = text(plan.title);
  if (!title) return null;
  const stops = state.stops
    .map(record)
    .filter((stop): stop is Record<string, unknown> => Boolean(stop) && Boolean(text(stop?.venueName)) && typeof stop?.position === "number")
    .sort((a, b) => (a.position as number) - (b.position as number))
    .map((stop) => ({ name: text(stop.venueName), pence: stopPence(stop.selectedDrinkPriceEvidence) }));
  const priced = stops.length > 0 && stops.every((stop) => stop.pence !== null);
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
    stops: stops.map(({ name, pence }) => ({ name, price: pence === null ? null : formatPence(pence) })),
    perHead: priced ? formatPence(stops.reduce((sum, stop) => sum + (stop.pence ?? 0), 0)) : null,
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
