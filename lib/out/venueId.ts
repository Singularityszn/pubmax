import type { WhatsOnRow } from "@/lib/whatsOn";

export function canonicalOutVenueId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const venueId = value.trim();
  return venueId.length > 0 ? venueId : null;
}

/** A listing that is not at a pub, carried with a priced pub a short walk away. */
export function outRowHasPintBefore(row: Pick<WhatsOnRow, "venueId" | "pintBefore">): boolean {
  return canonicalOutVenueId(row.venueId) === null && canonicalOutVenueId(row.pintBefore?.venueId) !== null;
}
