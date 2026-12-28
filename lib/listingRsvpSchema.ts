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

export function listingOccurrence(row: WhatsOnRow): ListingOccurrence | null {
  if (!row.venueId || row.kind === "deal") return null;
  const parsed = listingOccurrenceSchema.safeParse({
    listingId: row.id, venueId: row.venueId,
    ...(row.startsAt ? { startsAt: row.startsAt } : { startsDate: row.startsDate }),
  });
  return parsed.success ? parsed.data : null;
}
