import { planScheduledEndMs } from "@/lib/inviteExpiry";
import { closedPubLine, pubClosureLabel } from "@/lib/verifiedClosedPubs";

/** The label of a meeting pub that has closed. A crawl in the past stays as it was. */
export function crawlMeetingClosure(venueId: string | null | undefined, startsAt: string): string | null {
  const end = planScheduledEndMs(startsAt);
  return venueId && (end === null || end > Date.now()) ? pubClosureLabel(venueId) : null;
}

/** Nobody is told to meet at a pub that has closed. The host of an open crawl cannot change its place. */
export function crawlMeetingLine(name: string, closure: string | null | undefined): string {
  return closure ? closedPubLine(name, closure) : `Meet at ${name}.`;
}
