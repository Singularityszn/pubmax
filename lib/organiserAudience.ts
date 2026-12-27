import type { CrewAttendanceState } from "@/lib/crewAttendance";
import { parseEmail } from "@/lib/emailAddress";
import type { PlanInviteRsvpSummary, RsvpStatus } from "@/lib/planInvite";
import type { SocialCrewMembershipState, SocialCrewRole } from "@/lib/socialCrew";
import type { StoryState } from "@/lib/socialStories";

// Callers supply current membership for this occurrence. A response or a forwarded URL cannot grant it.
type Viewer = { role: SocialCrewRole; state: SocialCrewMembershipState };
type Visibility = { names: boolean; count: boolean; activity: boolean };
type GuestPreview = { names?: string[]; counts?: PlanInviteRsvpSummary["counts"]; activity?: string[] };

export function guestPreview(
  replies: PlanInviteRsvpSummary, policy: Visibility, viewer: Viewer, surface: "event" | "preview" | "calendar",
  activity: readonly string[] = [],
): GuestPreview {
  if (surface !== "event" || viewer.state !== "active") return {};
  return {
    ...(policy.count && { counts: { going: replies.counts.going, maybe: replies.counts.maybe } }),
    ...(policy.names && { names: replies.guests.map((person) => person.displayName) }),
    ...(policy.activity && policy.names && { activity: [...activity] }),
  };
}

type Channel = "inApp" | "push" | "email" | "sms" | "whatsapp";
type Reminder = { eventId: string; revision: number; channel: Channel; when: number };
type EventState = { id: string; revision: number; cancelled: boolean; start: number };
type Recipient = { id: string; state: SocialCrewMembershipState; reply: RsvpStatus; channels: readonly Channel[] };

export function deliveryPreview(job: Reminder, event: EventState, people: readonly Recipient[], now: number) {
  if (job.eventId !== event.id || job.revision !== event.revision || event.cancelled) return [];
  if (!(job.when <= now && now < event.start)) return [];
  const eligible = new Map<string, boolean>();
  for (const person of people) {
    if (!person.id || eligible.get(person.id) === false) continue;
    // A conflicting membership or preference must suppress the reminder in either input order.
    eligible.set(person.id, person.state === "active" && person.reply === "going" && person.channels.includes(job.channel));
  }
  return [...eligible].flatMap(([id, allowed]) => allowed ? [id] : []);
}

type Photo = { state: StoryState; contributed: boolean; publicConsent: boolean; withdrawn: boolean };
export function albumRights(viewer: Viewer, enabled: boolean, photo: Photo) {
  const add = enabled && viewer.state === "active";
  const view = add && photo.contributed && !photo.withdrawn && photo.state === "approved";
  return { add, view, publish: view && viewer.role === "owner" && photo.publicConsent };
}

type Subscriber = { address: string; name: string; permission: "subscribed" | "withdrawn" | "unknown"; source: string };

function cell(value: string) {
  const text = value.trim().replace(/[\r\n]+/g, " ").replaceAll('"', '""');
  return '"' + (/^[=+@-]/.test(text) ? "'" : "") + text + '"';
}

/** An opt-out takes precedence regardless of row order. Attendance alone supplies no mailing permission. */
export function audiencePreview(viewer: Viewer, rows: readonly Subscriber[]) {
  if (viewer.state !== "active" || viewer.role !== "owner") return null;
  const withdrawn = new Set<string>();
  const eligible = new Map<string, string>();
  for (const row of rows) {
    const address = parseEmail(row.address);
    if (!address) continue;
    if (row.permission === "withdrawn") withdrawn.add(address);
    if (row.permission === "subscribed" && row.source.trim()) eligible.set(address, row.name);
  }
  for (const address of withdrawn) eligible.delete(address);
  const lines = [...eligible].map(([address, name]) => [cell(address), cell(name)].join(","));
  return { count: eligible.size, csv: ["email,name", ...lines].join("\r\n") + "\r\n" };
}

type Attendance = {
  guestId: string; revision: number; reply: RsvpStatus | null;
  seats: number; attendance: CrewAttendanceState | null;
};

export function eventTotals(viewer: Viewer, views: number | null, history: readonly Attendance[], returning: number | null) {
  if (viewer.state !== "active" || viewer.role === "member") return null;
  const newest = new Map<string, Attendance>();
  for (const row of history) {
    if (!Number.isSafeInteger(row.seats) || row.seats < 0) return null;
    if ((newest.get(row.guestId)?.revision ?? -1) < row.revision) newest.set(row.guestId, row);
  }
  const guests = [...newest.values()];
  return {
    views, replies: guests.filter((row) => row.reply !== null).length,
    confirmedSeats: guests.reduce((seats, guest) => seats + guest.seats, 0),
    arrivals: guests.filter((row) => row.attendance === "attended").length,
    returns: returning,
  };
}
