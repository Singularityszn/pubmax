import { z } from "zod";
import type { WhatsOnRow } from "@/lib/whatsOn";

export const listingRsvpStatusSchema = z.enum(["going", "maybe", "not_going"]);
export type ListingRsvpStatus = z.infer<typeof listingRsvpStatusSchema>;
export const listingOccurrenceSchema = z.object({
  listingId: z.string().min(1).max(200),
  venueId: z.string().min(1).max(200),
  startsAt: z.iso.datetime({ offset: true }).optional(),
  startsDate: z.iso.date().optional(),
}).strict().refine((value) => Boolean(value.startsAt) !== Boolean(value.startsDate));
export type ListingOccurrence = z.infer<typeof listingOccurrenceSchema>;
export type ListingRsvpSummary = {
  occurrence: ListingOccurrence;
  status: ListingRsvpStatus | null;
  goingCount: number;
  matesGoing: string[];
};

export function listingGoingLine(summary: ListingRsvpSummary): string | null {
  if (summary.goingCount === 0) return null;
  const names = [...(summary.status === "going" ? ["You"] : []), ...summary.matesGoing].slice(0, 2);
  if (names.length === 0) return `${summary.goingCount} going`;
  const remaining = summary.goingCount - names.length;
  if (remaining > 0) return `${names.join(", ")} and ${remaining} more going`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are going`;
  return `${names[0]} ${names[0] === "You" ? "are" : "is"} going`;
}

export function listingOccurrence(row: WhatsOnRow): ListingOccurrence | null {
  if (!row.venueId || row.kind === "deal") return null;
  const parsed = listingOccurrenceSchema.safeParse({
    listingId: row.id, venueId: row.venueId,
    ...(row.startsAt ? { startsAt: row.startsAt } : { startsDate: row.startsDate }),
  });
  return parsed.success ? parsed.data : null;
}

export function listingOccurrenceKey(value: ListingOccurrence): string {
  return JSON.stringify([value.listingId, value.venueId,
    value.startsAt ? new Date(value.startsAt).toISOString() : value.startsDate]);
}

export type ListingRsvpState =
  | { phase: "loading" }
  | { phase: "ready"; summary: ListingRsvpSummary }
  | { phase: "saving"; summary?: ListingRsvpSummary; pendingStatus: ListingRsvpStatus }
  | { phase: "failed"; message: string; summary?: ListingRsvpSummary };

export function listingReplyLine(state: ListingRsvpState): string | null {
  if (state.phase === "saving") return "Saving your event reply…";
  if (state.phase !== "ready") return null;
  const { status } = state.summary;
  const going = listingGoingLine(state.summary);
  if (!status || status === "going") return going;
  const reply = status === "maybe" ? "You chose Maybe." : "You chose Can’t go.";
  return going ? `${reply} ${going}` : reply;
}

export type ListingRsvpEvent =
  | { type: "save"; status: ListingRsvpStatus }
  | { type: "received"; summary: ListingRsvpSummary }
  | { type: "failed"; message: string };

export function transitionListingRsvp(state: ListingRsvpState, event: ListingRsvpEvent): ListingRsvpState {
  switch (event.type) {
    case "save": return state.phase === "ready" || state.phase === "failed"
      ? { phase: "saving", summary: state.summary, pendingStatus: event.status } : state;
    case "received": return { phase: "ready", summary: event.summary };
    case "failed": return { phase: "failed", message: event.message,
      ...("summary" in state ? { summary: state.summary } : {}) };
    default: { const unreachable: never = event; return unreachable; }
  }
}
