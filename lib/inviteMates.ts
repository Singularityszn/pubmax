import { displayHandle } from "@/lib/handleDisplay";
import { closedPubLine } from "@/lib/verifiedClosedPubs";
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
  return {
    title: plan.title,
    when,
    where: open ? `${open.venueName}${others}` : meet?.shut ? closedPubLine(meet.venueName, meet.shut) : "Meeting pub to be confirmed",
    mapVenueId: open?.venueId ?? null,
    text: `${plan.title}, ${when}.${open ? ` Meet at ${open.venueName}.` : ""} Can you make it?`.slice(0, INVITE_TEXT_MAX),
  };
}

/** "@maya and @tom", then "3 mates". */
export function mateNames(handles: readonly string[]): string {
  return handles.length > 2 ? `${handles.length} mates` : handles.map(displayHandle).join(" and ");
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
