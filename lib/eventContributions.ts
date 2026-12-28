import { equalSharePence } from "@/lib/splitRoundTab";

type Target = { eventId: string; targetPence: number };
type Contribution = {
  id: string; eventId: string; amountPence: number;
  state: "pledged" | "opened" | "reported" | "confirmed";
};

export type PotEntry =
  | { state: "pledged"; id: string }
  | { state: "reported" | "confirmed"; id: string; amountPence: number };

type PotAction =
  | { type: "volunteer" }
  | { type: "reportPayment"; amountPence: number }
  | { type: "withdrawContribution"; id: string }
  | { type: "confirmPayment"; id: string; amountPence: number };

/** A replacement report gets a fresh reference, even if the amount is unchanged. */
export function changeContribution(current: PotEntry | undefined, action: PotAction, reference: string): PotEntry | null | undefined {
  switch (action.type) {
    case "volunteer":
      return current ?? { state: "pledged", id: reference };
    case "reportPayment":
      if (current && current.state !== "pledged") return current.amountPence === action.amountPence ? current : null;
      return { state: "reported", id: reference, amountPence: action.amountPence };
    case "withdrawContribution":
      if (!current || current.id !== action.id || current.state === "confirmed") return null;
      return undefined;
    case "confirmPayment":
      if (!current || current.id !== action.id || current.state === "pledged" || current.amountPence !== action.amountPence) return null;
      return current.state === "confirmed" ? current : { ...current, state: "confirmed" };
    default: {
      const unreachable: never = action;
      return unreachable;
    }
  }
}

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
export function contributionTotal(target: Target, entries: readonly Contribution[], previousPence = 0) {
  if (!validTarget(target) || !Number.isSafeInteger(previousPence) || previousPence < 0) return null;
  const receipts = new Map<string, number>();
  let confirmedPence = previousPence;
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
