import "server-only";

import { recapMomentId } from "@/lib/nightMemoryFirstKeep.server";
import { wordsOf } from "@/lib/recapNightWords";
import { createNightMemoryFromPlanRecap } from "@/lib/nightMemoryStore";
import type { NightMemory, NightMoment } from "@/lib/nightMemory";
import type { PendingPlanRecap } from "@/lib/planRecap";
import { recapWords, validatePendingPlanRecap } from "@/lib/planRecap";
import {
  planCompletionResult,
  planMemberIdentityResult,
} from "@/lib/planStore";
import { pendingPlanRecapStore } from "@/lib/pendingPlanRecapStore";

type PromotePlanRecapError =
  | "invalid"
  | "member_forbidden"
  | "member_unavailable"
  | "not_completed"
  | "completion_unavailable"
  | "conflict"
  | "memory_kept"
  | "save_failed";

export type PromotePlanRecapResult =
  | { ok: true; memory: NightMemory; moments: NightMoment[]; existing?: boolean }
  | { ok: false; error: PromotePlanRecapError };

/** A save can clear only a matching draft. A client with revisions must also know that exact revision. */
async function revisionHoldingWords(ownerId: string, recap: PendingPlanRecap, known?: string[]): Promise<string[]> {
  const stored = await pendingPlanRecapStore().getByCompletion(ownerId, recap.completionId).catch(() => null);
  if (!stored || (known?.length && !known.includes(stored.revision))) return [];
  return recapWords(stored) === recapWords(recap) ? [stored.revision] : [];
}

/**
 * Shared Plan → private Night Memory promotion. The Plan recap route and the
 * account claim path both use this so membership, canonical route matching, and
 * completionId idempotency stay one choke. Never publishes a Story.
 */
export async function promotePendingPlanRecapToMemory(
  ownerId: string,
  rawRecap: PendingPlanRecap,
  memberToken: string,
  known?: string[],
  mode: "claim" | "keep" | { repairMemoryId: string } = "claim",
): Promise<PromotePlanRecapResult> {
  const recap = validatePendingPlanRecap(rawRecap);
  if (!ownerId || !recap || !memberToken) return { ok: false, error: "invalid" };

  const identity = await planMemberIdentityResult(recap.planId, memberToken);
  if (!identity.ok) return { ok: false, error: "member_unavailable" };
  if (!identity.identity) return { ok: false, error: "member_forbidden" };

  const completionLookup = await planCompletionResult(recap.planId);
  if (!completionLookup.ok) return { ok: false, error: "completion_unavailable" };
  const completion = completionLookup.completion;
  if (!completion) return { ok: false, error: "not_completed" };

  const canonicalStops = completion.routeSnapshot
    .slice()
    .sort((left, right) => left.position - right.position);
  const matchesCanonical = recap.completionId === completion.id
    && recap.ending === completion.ending
    && JSON.stringify(recap.endingSelection) === JSON.stringify(completion.endingSelection ?? null)
    && recap.routeRevision === completion.routeRevision
    && Date.parse(recap.completedAt) === Date.parse(completion.completedAt)
    && recap.stops.length === canonicalStops.length
    && recap.stops.every((stop, index) => (
      stop.position === index
      && stop.venueId === canonicalStops[index]?.venueId
      && stop.venueName === canonicalStops[index]?.venueName
    ));
  if (!matchesCanonical) return { ok: false, error: "conflict" };

  const spent = await revisionHoldingWords(ownerId, recap, known);
  const saved = await createNightMemoryFromPlanRecap(ownerId, {
    ...recap,
    ending: completion.ending,
    endingSelection: completion.endingSelection ?? null,
    completedAt: completion.completedAt,
    routeRevision: completion.routeRevision,
    stops: canonicalStops.map((stop, index) => ({
      ...stop,
      position: index,
      caption: recap.stops[index]?.caption ?? "",
    })),
  }, typeof mode === "object" ? mode.repairMemoryId : undefined);
  if (saved === "changed") return { ok: false, error: "memory_kept" };
  if (!saved) return { ok: false, error: "save_failed" };
  // The recap page shows alternate drafts. Older clients discard theirs on any success.
  if (saved.existing && mode !== "claim") return { ok: true, ...saved };
  const words = wordsOf(recap);
  const captions = new Map(saved.moments.map((moment) => [moment.id, moment.caption]));
  const matches = saved.memory.title === words.title && words.captions.every(
    (caption, index) => captions.get(recapMomentId(saved.memory.id, index)) === caption,
  );
  if (!matches) {
    if (mode === "keep") return { ok: true, ...saved };
    return { ok: false, error: saved.existing ? "memory_kept" : "save_failed" };
  }

  // The saved revisions are spent. A later revision from another device stays on the account.
  if (spent.length) await pendingPlanRecapStore().remove(ownerId, recap.completionId, spent);
  return { ok: true, memory: saved.memory, moments: saved.moments };
}
