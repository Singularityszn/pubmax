import { trackEvent } from "@/lib/analytics";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { authedActionJson } from "@/lib/authedFetch";
import type { KeptNight } from "@/lib/planKeptNight.server";
import {
  noteKnownRecapWords,
  pendingPlanRecapIsSomebodyElses,
  readPendingPlanRecap,
  resolvePendingPlanRecap,
  type PendingPlanRecap,
} from "@/lib/planRecap";
import { choosePendingPlanRecap } from "@/lib/planRecapSync.client";
import {
  fetchPlanSeat,
  parsePlanCapabilitySnapshot,
  readPlanCapabilitySnapshot,
  restorePlanCapability,
} from "@/lib/planSessionCapability";

const CHECK_FAILED = "We could not check your Memories, so nothing was saved.";

async function memberToken(planId: string): Promise<string> {
  const read = () => parsePlanCapabilitySnapshot(readPlanCapabilitySnapshot(planId)).token;
  if (!read()) await restorePlanCapability(planId);
  const token = read();
  if (!token) throw new Error("Open the plan in this browser first. Nothing was saved.");
  return token;
}

/** The words this account already typed for the night. This only reads: it removes no copy and writes none. */
async function typedRecap(blank: PendingPlanRecap, signal: AbortSignal): Promise<PendingPlanRecap | null> {
  const { response, body } = await authedActionJson<{ drafts?: PendingPlanRecap[] }>(
    "/api/me/pending-plan-recaps", { cache: "no-store", signal }, { requiresIdentity: true },
  );
  if (!response.ok) throw new Error(CHECK_FAILED);
  const ofThisNight = (draft: PendingPlanRecap | null | undefined) =>
    draft?.planId === blank.planId && draft.completionId === blank.completionId ? draft : null;
  return choosePendingPlanRecap({
    local: pendingPlanRecapIsSomebodyElses(blank.planId) ? null : ofThisNight(readPendingPlanRecap(blank.planId)),
    owned: body.drafts?.map(ofThisNight).find(Boolean) ?? null,
    typedDuringRead: false,
  }).recap;
}

/**
 * Saves the night as one private Memory and answers its id. Nothing is posted.
 * A Memory that is already there stays as it is. Throws the sentence to show.
 */
export async function keepNight(blank: PendingPlanRecap, signal: AbortSignal): Promise<string> {
  const token = await memberToken(blank.planId);
  const recap = await typedRecap(blank, signal) ?? blank;
  const { response, body } = await authedActionJson<{ memory?: { id: string }; existing?: boolean }>(
    `/api/plans/${blank.planId}/recap`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ memberToken: token, recap, known: noteKnownRecapWords(recap), onlyIfAbsent: true }),
      signal,
    },
    { requiresIdentity: true },
  );
  if (!response.ok || !body.memory) throw new Error(errorMessageFrom(body, "Could not save this private Memory."));
  // Words that did not go into the Memory stay where they are.
  if (!body.existing) {
    if (!pendingPlanRecapIsSomebodyElses(blank.planId)) resolvePendingPlanRecap(recap, "saved");
    trackEvent("night_memory_created", { source: "completed_plan" });
  }
  return body.memory.id;
}

/** The photo album of this night. Makes a private one when there is none. */
export async function albumOf(planId: string, title: string, signal: AbortSignal): Promise<string> {
  const read = await fetchPlanSeat(`/api/plans/${planId}/recap`, { cache: "no-store", signal });
  const kept = read.ok ? (await read.json() as { kept?: KeptNight | null }).kept : null;
  if (kept?.storyId) return kept.storyId;
  if (!kept?.memoryId) throw new Error("The photos could not be opened. Try again.");
  const { response, body } = await authedActionJson<{ story?: { id: string } }>("/api/night-stories", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ memoryId: kept.memoryId, title }),
    signal,
  }, { requiresIdentity: true });
  if (!response.ok || !body.story) throw new Error(errorMessageFrom(body, "The photos could not be opened. Try again."));
  return body.story.id;
}
