import { budgetCeiling, readBudgetChoice } from "@/lib/budgetChoice";
import { wantsPlanIdeas } from "@/lib/planIdeas";
import { PLAN_QUERY_PARAM } from "@/lib/mapArrivalParams";
import type { PubPalMemory, PubPalMemoryKind } from "@/lib/pubPal";

/** The longest question the Pal chat takes (app/api/pub-pal/chat). */
export const PAL_ASK_LIMIT = 500;

/** Parts of a night to build the ask from. Each is a whole sentence, so any mix reads as one message. */
export const PAL_NIGHT_STARTERS = [
  { label: "Three pubs", picture: "🚶", line: "Plan three pubs with short walks." },
  { label: "For four", picture: "👥", line: "There are four of us." },
  { label: "Quiet", picture: "🌿", line: "Somewhere quiet enough to talk." },
  { label: "Food too", picture: "🍔", line: "We want food." },
  { label: "Night ideas", picture: "🎯", line: "Give us night ideas." },
] as const;

export function palIdeaHref(ask: string) {
  if (ask.trim().length > PAL_ASK_LIMIT || !wantsPlanIdeas(ask)) return null;
  // Keep the description, including access requests, out of the page request and referrer.
  return `/plan#${new URLSearchParams({ [PLAN_QUERY_PARAM]: ask.trim() })}` as const;
}

const USUAL_KINDS: ReadonlySet<PubPalMemoryKind> = new Set([
  "venue_preference",
  "atmosphere_preference",
  "accessibility_preference",
  "transport_preference",
  "drink_preference",
  "food_preference",
]);

function sentence(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return /[.!?]$/.test(clean) ? clean : `${clean}.`;
}

/** The preferences the person confirmed. A line inferred from a night is not one. */
export function palUsualLines(memories: readonly PubPalMemory[]): { id: string; label: string; line: string }[] {
  return memories
    .filter((memory) => USUAL_KINDS.has(memory.kind) && memory.provenance !== "completed_plan" && memory.value.trim())
    .map((memory) => ({ id: memory.id, label: memory.value.replace(/\s+/g, " ").trim(), line: sentence(memory.value) }));
}

/** The pint budget this device was given at first run, or null for none and "No limit". */
export function savedBudgetLine(): string | null {
  const choice = readBudgetChoice();
  const ceiling = choice ? budgetCeiling(choice) : null;
  return ceiling === null ? null : `£${ceiling} or less a pint.`;
}

export function askHasLine(ask: string, line: string): boolean {
  return ask.includes(line);
}

/** Put a line in the ask, or take it back out. Null when it would not fit. */
export function toggleAskLine(ask: string, line: string): string | null {
  if (askHasLine(ask, line)) return ask.replace(line, "").replace(/ {2,}/g, " ").trim();
  const start = ask.trim();
  const next = start ? `${sentence(start)} ${line}` : line;
  return next.length > PAL_ASK_LIMIT ? null : next;
}
