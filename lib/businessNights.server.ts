import "server-only";

import { isOpenSentNight, pubEndNote, pubEndReasonsFor, sentNights, type PubEndReason, type SentNight } from "@/lib/businessNights";
import { londonDayKey } from "@/lib/londonHour";
import { operatorProposalsStore } from "@/lib/operatorProposalsStore";
import { londonServiceDayBounds } from "@/lib/whatsOn";

/**
 * What this pub sent and where each stands. The Tonight list keeps the pub's newest rows and the last few that
 * closed. `whole` is for a count of one day: it keeps each row that closed, and THROWS when the pub has sent more
 * rows than one read holds. THROWS when it cannot be read.
 */
export async function readBusinessNights(venueId: string, now = Date.now(), whole = false): Promise<SentNight[]> {
  // The London night that is on now. It is still yesterday's until 04:00, as a published deal's is.
  const serviceDay = londonDayKey(Date.parse(londonServiceDayBounds(now).start));
  return sentNights(await operatorProposalsStore().listNightsForVenue(venueId, whole), serviceDay, now, whole ? Number.POSITIVE_INFINITY : undefined);
}

/**
 * The pub takes down its own quiz, match or deal, live or still waiting. It is the same decline a
 * moderator makes, so what was published leaves at once. False for a row that is not this pub's to end,
 * or a reason that does not fit it. THROWS when it cannot be saved.
 */
export async function endBusinessNight(venueId: string, id: string, reason: PubEndReason, now = Date.now()): Promise<boolean> {
  const night = (await readBusinessNights(venueId, now)).find((row) => row.id === id);
  if (!night || !isOpenSentNight(night) || !pubEndReasonsFor(night.kind).includes(reason)) return false;
  const { outcome } = await operatorProposalsStore().decide(id, "declined", pubEndNote(reason));
  return outcome === "declined";
}
