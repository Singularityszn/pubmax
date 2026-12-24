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

const CHECK_FAILED = "We could not check your Memories, so nothing was saved.";
const ALBUM_FAILED = "The photos could not be opened. Try again.";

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

async function save(blank: PendingPlanRecap, words: NightWords, how: object, signal: AbortSignal) {
  const { response, body } = await authedActionJson<{ kept?: KeptNight | null; existing?: boolean }>(
    `/api/plans/${blank.planId}/recap`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ memberToken: await memberToken(blank.planId), recap: withWords(blank, words), ...how }),
      signal,
    },
    { requiresIdentity: true },
  );
  if (!response.ok) throw new Error(errorMessageFrom(body, "Could not save this private Memory."));
  if (!body.kept) throw new Error("The night was saved, but we could not read it back. Try again.");
  // The device copy goes only when the Memory holds the same words.
  const local = readPendingPlanRecap(blank.planId);
  if (local?.completionId === blank.completionId && wordsKey(wordsOf(local)) === wordsKey(body.kept.words)) {
    resolvePendingPlanRecap(local, "saved");
  }
  return { kept: body.kept, existing: body.existing === true };
}

/**
 * Saves the night as one private Memory and answers what the account now holds.
 * Nothing is posted. A Memory that is already there keeps its own words, so read
 * `words` in the answer. Throws the sentence to show.
 */
export async function keepNight(blank: PendingPlanRecap, words: NightWords, signal: AbortSignal): Promise<KeptNight> {
  const { kept, existing } = await save(blank, words, { onlyIfAbsent: true }, signal);
  if (!existing) trackEvent("night_memory_created", { source: "completed_plan" });
  // Another tab can still be writing its pubs, so look once more before the page says they are missing.
  return existing && !kept.words ? readKept(blank.planId, signal) : kept;
}

/** Puts these words in the Memory in place of `shown`, the words the person just read there. */
export async function replaceNightWords(blank: PendingPlanRecap, words: NightWords, shown: NightWords | null, signal: AbortSignal): Promise<KeptNight> {
  return (await save(blank, words, { replaces: wordsKey(shown) }, signal)).kept;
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
