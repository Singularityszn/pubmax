// Three overlapping reads cover the staggered receipts from mixed connections.
// A further burst needs only one more read, even while all three are busy.
const MAX_READS = 3;

type Batch =
  | { phase: "idle"; running: number }
  | { phase: "collecting" | "queued"; running: number; combined: boolean };

export const INITIAL_RECEIPT_BATCH: Batch = { phase: "idle", running: 0 };
export type ReceiptEvent = "receipt" | "deadline" | "finished" | "recover";

export function transitionReceiptBatch(
  state: Batch,
  event: ReceiptEvent,
): { state: Batch; effect?: "wait" | "read" | "read-combined" } {
  if (event === "receipt") {
    if (state.phase !== "idle") return { state: state.combined ? state : { ...state, combined: true } };
    return { state: { ...state, phase: "collecting", combined: false }, effect: "wait" };
  }

  if (event === "deadline") {
    if (state.phase !== "collecting") return { state };
    if (state.running >= MAX_READS) return { state: { ...state, phase: "queued" } };
  } else {
    if (!state.running) return { state };
    state = { ...state, running: state.running - 1 };
    if (state.phase === "collecting" || (state.phase === "idle" && event === "finished")) return { state };
  }

  // A transient failure of a combined read can spend one of the other
  // receipts. A single read has no spare receipt, so it cannot loop.
  return {
    state: { phase: "idle", running: state.running + 1 },
    effect: state.phase !== "idle" && state.combined ? "read-combined" : "read",
  };
}
