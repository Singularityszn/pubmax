import type { ComposerRequestOwner } from "@/lib/planComposerHandoff";
import { PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY } from "@/lib/planDraftStorage";

type PlanRecords = Omit<ComposerRequestOwner, "identity">;

function savedTime(raw: string | null | undefined): number {
  try {
    const record = raw ? JSON.parse(raw) as { savedAt?: unknown; acceptedAt?: unknown } | null : null;
    const saved = record?.savedAt ?? record?.acceptedAt;
    return typeof saved === "string" ? Date.parse(saved) : NaN;
  } catch { return NaN; }
}

/**
 * The saved Plan records a signed-out reader may open. Records saved before the
 * device's owner went away stay stored for that owner, and `held` says so.
 */
export function planRecordsForReader(records: PlanRecords, ownerAwaySince: number | null): PlanRecords & { held: boolean } {
  let held = false;
  function open(scope: PlanRecords["session"]): PlanRecords["session"] {
    if (!scope || ownerAwaySince === null) return scope;
    return Object.fromEntries(Object.entries(scope).map(([key, raw]) => {
      // The first draft format has no date. Its paired copy carries it.
      const dated = key === PLAN_DRAFT_KEY ? scope[PLAN_DRAFT_V2_KEY] : raw;
      if (!raw || savedTime(dated) >= ownerAwaySince) return [key, raw];
      held = true;
      return [key, null];
    }));
  }
  const readable = { session: open(records.session), local: open(records.local) };
  return { ...readable, held };
}
