import { isRecord } from "@/lib/isRecord";
// Browser-safe public-invite constants + DTO shapes. NO server imports here
// (no @/lib/supabase, no node:crypto) so the "use client" invite form and
// page can share one source of truth with the server store and routes,
// mirroring the split between lib/reactions.ts and lib/reactionsStore.ts.

export const RSVP_STATUSES = ["going", "maybe"] as const;
type PublicRsvpStatus = (typeof RSVP_STATUSES)[number];
export type RsvpStatus = PublicRsvpStatus | "declined";

const RSVP_STATUS_SET = new Set<string>(RSVP_STATUSES);
export function isPublicRsvpStatus(value: unknown): value is PublicRsvpStatus {
  return typeof value === "string" && RSVP_STATUS_SET.has(value);
}

export function isRsvpStatus(value: unknown): value is RsvpStatus {
  return value === "declined" || isPublicRsvpStatus(value);
}

const GUEST_DISPLAY_NAME_MAX = 60;

/**
 * F10: two separate ceilings. GUEST_LIST_DISPLAY_CAP trims the visible guest
 * list (summarize() slices to the newest N; `counts` still tallies every
 * row, so the honest "+N more" line is `counts.going + counts.maybe -
 * guests.length`). RSVP_PLAN_CEILING is the hard write-side limit: a brand
 * new guest is refused once a plan already holds this many RSVP rows, but an
 * existing guest can still change Going/Maybe at the ceiling.
 */
export const GUEST_LIST_DISPLAY_CAP = 40;
export const RSVP_PLAN_CEILING = 200;

/** One guest's public RSVP row, as shown on the invite card guest list. */
export type PlanInviteGuest = { id: string; displayName: string; status: PublicRsvpStatus };

/** The full RSVP tally: true counts plus the visible guest list (capped, newest first). */
export type PlanInviteRsvpSummary = {
  counts: { going: number; maybe: number };
  guests: PlanInviteGuest[];
};

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** Guards the public RSVP response before client state consumes it. */
export function isPlanInviteRsvpSummary(value: unknown): value is PlanInviteRsvpSummary {
  if (!isRecord(value) || !isRecord(value.counts) || !Array.isArray(value.guests)) return false;
  if (!isNonNegativeInteger(value.counts.going) || !isNonNegativeInteger(value.counts.maybe)) {
    return false;
  }
  if (value.counts.going + value.counts.maybe > RSVP_PLAN_CEILING) return false;
  if (value.guests.length > GUEST_LIST_DISPLAY_CAP) return false;

  const guestIds = new Set<string>();
  const visibleCounts: Record<PublicRsvpStatus, number> = { going: 0, maybe: 0 };
  for (const guest of value.guests) {
    const guestId = isRecord(guest) && typeof guest.id === "string" ? guest.id.trim() : "";
    if (
      !isRecord(guest) ||
      guestId.length === 0 ||
      guestIds.has(guestId) ||
      typeof guest.displayName !== "string" ||
      guest.displayName.trim().length === 0 ||
      guest.displayName.length > GUEST_DISPLAY_NAME_MAX ||
      !isPublicRsvpStatus(guest.status)
    ) {
      return false;
    }
    guestIds.add(guestId);
    visibleCounts[guest.status] += 1;
  }

  return value.counts.going >= visibleCounts.going && value.counts.maybe >= visibleCounts.maybe;
}

// A guest's reply is remembered on their own device, per Plan, as the id of its
// row on the guest list. The list stays the truth: a reply the host removed, or
// one changed elsewhere, reads as the list has it. "declined" has no public row.
export const INVITE_RSVP_DEVICE_PREFIX = "pubmax:inviteRsvp:v1:";

export type InviteRsvpDeviceStorage = Pick<Storage, "getItem" | "setItem">;

export function inviteRsvpDeviceKey(planId: string): string {
  return `${INVITE_RSVP_DEVICE_PREFIX}${planId.trim()}`;
}

/** "declined", the reply's row id, or null. Older builds stored a bare "1", which names no row. */
export function readDeviceRsvp(planId: string, storage: InviteRsvpDeviceStorage | null): string | null {
  if (!planId.trim() || !storage) return null;
  try {
    const kept = storage.getItem(inviteRsvpDeviceKey(planId));
    return kept && kept !== "1" ? kept : null;
  } catch {
    return null;
  }
}

/** Written only after the server accepted the reply. */
export function keepDeviceRsvp(planId: string, storage: InviteRsvpDeviceStorage | null, reply: string): void {
  if (!planId.trim() || !storage) return;
  try {
    storage.setItem(inviteRsvpDeviceKey(planId), reply);
  } catch {
    // Storage full or denied. The reply still landed.
  }
}

/** The row a saved reply became: the one this device knew, else the new one under that name. */
export function savedRsvpRow(
  summary: PlanInviteRsvpSummary,
  before: PlanInviteRsvpSummary | null,
  knownId: string | null,
  displayName: string | null,
): PlanInviteGuest | null {
  const named = summary.guests.filter((guest) => guest.displayName === displayName);
  return summary.guests.find((guest) => guest.id === knownId)
    ?? named.find((guest) => !before?.guests.some((earlier) => earlier.id === guest.id))
    ?? named[0]
    ?? null;
}
