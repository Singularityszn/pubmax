import { equalSharePence } from "@/lib/splitRoundTab";

type Target = { eventId: string; targetPence: number };
type Contribution = {
  id: string; eventId: string; amountPence: number;
  state: "pledged" | "opened" | "reported" | "confirmed";
};

function validTarget(target: Target) {
  return !!target.eventId.trim() && Number.isSafeInteger(target.targetPence) && target.targetPence > 0;
}

/** A voluntary suggestion for the people who opted in. No debt or admission status is created. */
export function suggestedShares(target: Target, volunteers: readonly string[]) {
  if (!validTarget(target)) return [];
  const unique = [...new Set(volunteers.filter((id) => id.trim()))];
  return unique.map((id, index) => ({ id, pence: equalSharePence(target.targetPence, unique.length, index) }));
}

/** The caller must supply confirmations from the recipient. A sender report cannot confirm a receipt. */
export function contributionTotal(target: Target, entries: readonly Contribution[]) {
  if (!validTarget(target)) return null;
  const receipts = new Map<string, number>();
  let confirmedPence = 0;
  for (const row of entries) {
    if (row.eventId !== target.eventId || row.state !== "confirmed") continue;
    if (!row.id.trim() || !Number.isSafeInteger(row.amountPence) || row.amountPence <= 0) return null;
    const previous = receipts.get(row.id);
    if (previous !== undefined && previous !== row.amountPence) return null;
    if (previous !== undefined) continue;
    receipts.set(row.id, row.amountPence);
    confirmedPence += row.amountPence;
    if (!Number.isSafeInteger(confirmedPence)) return null;
  }
  return {
    confirmedPence,
    remainingPence: Math.max(0, target.targetPence - confirmedPence),
    excessPence: Math.max(0, confirmedPence - target.targetPence),
  };
}
