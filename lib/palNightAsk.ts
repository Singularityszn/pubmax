import { budgetCeiling, readBudgetChoice } from "@/lib/budgetChoice";
import type { PubPalMemory, PubPalMemoryKind } from "@/lib/pubPal";

/** The longest question the Pal chat takes (app/api/pub-pal/chat). */
export const PAL_ASK_LIMIT = 500;

export function subscribePalDraft(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

/** A draft takes precedence over a link that would send an ask immediately. */
export function linkedPalDraft(url: URL) {
  const fragment = new URLSearchParams(url.hash.slice(1));
  const text = (fragment.get("draft") ?? url.searchParams.get("draft"))?.trim();
  if (text === undefined) return null;
  return { text: text.length <= PAL_ASK_LIMIT ? text : "", shared: fragment.has("draft") };
}

/** Consume it once, so another account cannot reopen the same question. */
export function takePalDraft(): string {
  const url = new URL(window.location.href);
  const draft = linkedPalDraft(url);
  if (!draft) return "";
  url.searchParams.delete("draft");
  url.searchParams.delete("ask");
  if (draft.shared) url.hash = "";
  window.history.replaceState(window.history.state, "", url);
  return draft.text;
}

/** Parts of a night to build the ask from. Each is a whole sentence, so any mix reads as one message. */
export const PAL_NIGHT_STARTERS = [
  { label: "Three pubs", picture: "🚶", line: "Plan three pubs with short walks." },
  { label: "For four", picture: "👥", line: "There are four of us." },
  { label: "Quiet", picture: "🌿", line: "Somewhere quiet enough to talk." },
  { label: "Food too", picture: "🍔", line: "We want food." },
] as const;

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
