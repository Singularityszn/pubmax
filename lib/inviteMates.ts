import { displayHandle } from "@/lib/handleDisplay";
import { closedPubLine } from "@/lib/verifiedClosedPubs";
import { londonDateTimeInputFromIso } from "@/lib/planIntake";
import { planNightTitle } from "@/lib/planNight";
import { planMeetingStop } from "@/lib/planStopsAhead";
import type { PlanState } from "@/lib/plan";
import { nightWhen } from "@/lib/repeatNight";

/** Room for the link inside one direct message (MAX_MESSAGE_BODY). */
export const INVITE_TEXT_MAX = 500;

/** Where and when a mate is asked to turn up. `mapVenueId` is null when that pub has shut. */
export function invitedNight(state: PlanState): { title: string; when: string; where: string; mapVenueId: string | null; text: string } {
  const { plan } = state;
  const when = nightWhen(plan.startTime);
  const meet = planMeetingStop(state, state.stops);
  const more = state.stops.length - 1;
  const others = more > 0 ? `, then ${more} more ${more === 1 ? "pub" : "pubs"}` : "";
  const open = meet && !meet.shut ? meet : null;
  const start = londonDateTimeInputFromIso(plan.startTime);
  const message = open && start && plan.title === planNightTitle(start, null, open.venueName)
    ? `Meet at ${open.venueName} on ${when}.`
    : `${plan.title}, ${when}.${open ? ` Meet at ${open.venueName}.` : ""}`;
  return {
    title: plan.title,
    when,
    where: open ? `${open.venueName}${others}` : meet?.shut ? closedPubLine(meet.venueName, meet.shut) : "Pub to be confirmed",
    mapVenueId: open?.venueId ?? null,
    text: `${message} Can you make it?`.slice(0, INVITE_TEXT_MAX),
  };
}

/** "@maya and @tom", then "3 mates". */
export function mateNames(handles: readonly string[]): string {
  return handles.length > 2 ? `${handles.length} friends` : handles.map(displayHandle).join(" and ");
}

/**
 * The message id for one host asking one mate through one invite link. It is
 * worked out, not stored, so a retry after a lost answer, a reload or an account
 * switch finds the message already sent. `unsentId` names an invite the host took
 * back, so the next one is a new message.
 */
export async function inviteMessageId(hostId: string, inviteToken: string, mate: string, unsentId = ""): Promise<string> {
  const text = JSON.stringify(["invite-mate", hostId, inviteToken, mate, unsentId]);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  const hex = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const askEvent = (planId: string) => `pubmax:invite-mates:${planId}`;

/** True when the page can invite right now. False leaves the caller's own link to work. */
export function askToInviteMates(planId: string): boolean {
  return !window.dispatchEvent(new CustomEvent(askEvent(planId), { cancelable: true }));
}

export function onAskToInviteMates(planId: string, open: () => void): () => void {
  const listen = (event: Event) => { event.preventDefault(); open(); };
  window.addEventListener(askEvent(planId), listen);
  return () => window.removeEventListener(askEvent(planId), listen);
}
