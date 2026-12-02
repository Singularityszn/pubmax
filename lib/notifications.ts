// Notification vocabulary and validation. The store and emit helper live in
// lib/notificationsStore.ts. Inbox ownership is enforced by
// app/api/notifications/route.ts. Crew membership activity is recipient-private.

import { normalizeHandle } from "@/lib/profiles";
import type { FollowRelation } from "@/lib/followRelation";
import { cleanText } from "@/lib/textClean";

export const ACTIVITY_REFRESH_EVENT = "pubmax:activity-refresh";

// The event kinds a notification can carry. Kept in lockstep with the
// notifications_kind_chk constraint (0010, widened by 0223). The two crew kinds
// tell a host about a join request and a guest that the host let them in.
export const NOTIFICATION_KINDS = [
  "follow",
  "reaction",
  "comment",
  "crawl_save",
  "crew_join_request",
  "crew_join_accepted",
  "rsvp_going",
  "rsvp_maybe",
  "rsvp_declined",
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

const KIND_SET: ReadonlySet<string> = new Set(NOTIFICATION_KINDS);
export function isNotificationKind(value: unknown): value is NotificationKind {
  return typeof value === "string" && KIND_SET.has(value);
}

// The DTO a recipient's inbox renders. `subjectRef` is an opaque pointer
// the read side turns into a link.
// `subjectLabel` names the subject, or the guest when a Plan RSVP has no actor handle.
export type NotificationDTO = {
  id: string;
  actorHandle: string;
  kind: NotificationKind;
  subjectRef?: string;
  subjectLabel?: string;
  createdAt: string;
  read: boolean;
  followRelation?: FollowRelation;
};

// The write payload. Every field is re-cleaned at the store boundary; the emit
// helper below is the one call site the write paths use.
export type NewNotification = {
  recipientHandle: string;
  actorHandle: string;
  kind: NotificationKind;
  subjectRef?: string;
  subjectLabel?: string;
};

function isRsvpNotificationKind(kind: NotificationKind): boolean {
  return kind === "rsvp_going" || kind === "rsvp_maybe" || kind === "rsvp_declined";
}

const MAX_SUBJECT_REF = 200;
const MAX_SUBJECT_LABEL = 120;

/**
 * Normalise an untrusted notification. Returns null when it can't be delivered:
 * an unknown kind, a missing recipient, or a self-directed event. Account-free
 * Plan RSVPs carry a guest name in place of an actor handle.
 */
export function cleanNotification(input: NewNotification): NewNotification | null {
  const recipientHandle = normalizeHandle(input.recipientHandle);
  const actorHandle = normalizeHandle(input.actorHandle);
  if (!recipientHandle || recipientHandle === actorHandle || !isNotificationKind(input.kind)) return null;
  const subjectRef = cleanText(input.subjectRef, MAX_SUBJECT_REF);
  const subjectLabel = cleanText(input.subjectLabel, MAX_SUBJECT_LABEL);
  if (!actorHandle && !(isRsvpNotificationKind(input.kind) && subjectRef.startsWith("plan:") && subjectLabel)) {
    return null;
  }
  return {
    recipientHandle,
    actorHandle,
    kind: input.kind,
    ...(subjectRef ? { subjectRef } : {}),
    ...(subjectLabel ? { subjectLabel } : {}),
  };
}
