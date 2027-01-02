/**
 * One Pint Drop POST, keyed by its client request id. A response for another
 * request, or one that lands after the account changed, changes nothing.
 */
export type PintDropSubmission =
  | { phase: "posting"; requestId: string; accountRevision: number }
  | { phase: "failed"; requestId: string; message: string; canRetry: boolean }
  | { phase: "saved"; requestId: string; dropId: string };

export type PintDropSubmissionEvent =
  | { type: "succeeded"; requestId: string; accountRevision: number; dropId: string }
  | { type: "failed"; requestId: string; accountRevision: number; message: string; canRetry: boolean };

export function startPintDropSubmission(requestId: string, accountRevision: number): PintDropSubmission {
  return { phase: "posting", requestId, accountRevision };
}

export function transitionPintDropSubmission(
  state: PintDropSubmission,
  event: PintDropSubmissionEvent,
): PintDropSubmission {
  if (
    state.phase !== "posting" ||
    state.requestId !== event.requestId ||
    state.accountRevision !== event.accountRevision
  ) return state;
  return event.type === "succeeded"
    ? { phase: "saved", requestId: event.requestId, dropId: event.dropId }
    : { phase: "failed", requestId: event.requestId, message: event.message, canRetry: event.canRetry };
}

/**
 * False when the same post can only get the same answer. A sign-in, a handle, a
 * cut-off body, a busy server and a lost connection can all end, so those keep their retry.
 */
export function canResendPintDrop(answer: unknown): boolean {
  const code = (answer as { code?: unknown } | null)?.code;
  return code !== "INVALID_REQUEST" && code !== "DAILY_PRICE_LIMIT";
}

/** No answer came back, so the post may be saved. The same key finds it. */
export const PINT_DROP_UNCONFIRMED = "Couldn't confirm it posted. Try again. It won't post twice.";

/** What to say when an answer carries no message of its own. A gateway can fail after the post is saved. */
export function pintDropFailureFallback(status: number, refused: string): string {
  return status >= 500 ? PINT_DROP_UNCONFIRMED : refused;
}
