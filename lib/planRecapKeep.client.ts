import { trackEvent } from "@/lib/analytics";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { authedActionJson } from "@/lib/authedFetch";
import type { KeptNight } from "@/lib/planKeptNight.server";
import { readPendingPlanRecap, resolvePendingPlanRecap, type PendingPlanRecap } from "@/lib/planRecap";
import {
  fetchPlanSeat,
  parsePlanCapabilitySnapshot,
  readPlanCapabilitySnapshot,
  restorePlanCapability,
} from "@/lib/planSessionCapability";
import { withWords, wordsKey, wordsOf, type NightWords } from "@/lib/recapNightWords";
import { discardBody } from "@/lib/responseBody";
import { EMPTY_COMMENT_DRAFT, readCommentDraft, writeCommentDraft } from "@/lib/socialDrafts";

const CHECK_FAILED = "Couldn't check your Memories. Nothing was saved.";
const ALBUM_FAILED = "Couldn't open the photos. Try again.";

// A half-written favourite sits with this account's comment drafts, which leave the device at sign-out.
const favouriteDraft = (blank: PendingPlanRecap) => `night-recap:${blank.completionId}`;

/** The pub and note that this account has not saved yet. */
export function readFavouriteDraft(accountId: string | null, blank: PendingPlanRecap): { venueId: string | null; note: string } {
  const { replyTo, body } = readCommentDraft(accountId, favouriteDraft(blank));
  return { venueId: replyTo, note: body };
}

export function writeFavouriteDraft(accountId: string | null, blank: PendingPlanRecap, draft: { venueId: string | null; note: string } | null): void {
  writeCommentDraft(accountId, favouriteDraft(blank), draft ? { body: draft.note, replyTo: draft.venueId, replyBody: "" } : EMPTY_COMMENT_DRAFT);
}

async function memberToken(planId: string): Promise<string> {
  const read = () => parsePlanCapabilitySnapshot(readPlanCapabilitySnapshot(planId)).token;
  if (!read()) await restorePlanCapability(planId);
  const token = read();
  if (!token) throw new Error("Open the plan in this browser first. Nothing was saved.");
  return token;
}

/** The words this device holds for the night. Nothing says who typed them. */
export function deviceWords(blank: PendingPlanRecap): NightWords | null {
  const local = readPendingPlanRecap(blank.planId);
  return local?.completionId === blank.completionId ? wordsOf(local) : null;
}

/** What this account holds of the night now. Another tab can have changed it since the page opened. */
export async function readKept(planId: string, signal: AbortSignal): Promise<KeptNight> {
  const read = await fetchPlanSeat(`/api/plans/${planId}/recap`, { cache: "no-store", signal });
  if (!read.ok) {
    discardBody(read);
    throw new Error(CHECK_FAILED);
  }
  const { kept } = await read.json() as { kept?: KeptNight | null };
  if (!kept) throw new Error(CHECK_FAILED);
  return kept;
}

/** A first save keeps one private Memory. Repair can only add the pubs to that same Memory. */
export async function keepNight(
  blank: PendingPlanRecap,
  words: NightWords,
  signal: AbortSignal,
  repairMemoryId?: string,
): Promise<KeptNight> {
  const { response, body } = await authedActionJson<{ kept?: KeptNight | null; existing?: boolean }>(
    `/api/plans/${blank.planId}/recap`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ memberToken: await memberToken(blank.planId), recap: withWords(blank, words), onlyIfAbsent: true, repairMemoryId }),
      signal,
    },
    { requiresIdentity: true },
  );
  if (!response.ok) throw new Error(errorMessageFrom(body, "Couldn't save this Memory."));
  if (!body.kept) throw new Error("Saved, but we couldn't load it. Try again.");
  // The device copy goes only when the Memory holds the same words.
  const local = readPendingPlanRecap(blank.planId);
  if (local?.completionId === blank.completionId && wordsKey(wordsOf(local)) === wordsKey(body.kept.words)) {
    resolvePendingPlanRecap(local, "saved");
  }
  if (!body.existing) trackEvent("night_memory_created", { source: "completed_plan" });
  // Another tab can still be writing the pubs.
  return body.existing && !body.kept.words ? readKept(blank.planId, signal) : body.kept;
}

/** Makes the private photo album of a kept night. */
export async function makeAlbum(memoryId: string, title: string, signal: AbortSignal): Promise<string> {
  const { response, body } = await authedActionJson<{ story?: { id: string } }>("/api/night-stories", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ memoryId, title }),
    signal,
  }, { requiresIdentity: true });
  if (!response.ok || !body.story) throw new Error(errorMessageFrom(body, ALBUM_FAILED));
  return body.story.id;
}
