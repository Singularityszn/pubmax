import {
  roundJsonRequest,
  runRoundMutationForCurrentUser,
  type RoundAppendSnapshot,
  type RoundRequestIdentity,
} from "@/lib/roundRequest";

/**
 * Best-effort: append this venue as a stop on the open Round. Fail-soft — a
 * miss (closed / network) must never undo a successful drop. Joins first so a
 * viewer who stamped the Round from the page can append without a separate
 * join step, then uses the existing `addStop` action.
 */
async function appendStopToActiveRound(input: {
  identity: RoundRequestIdentity;
  code: string;
  handle: string;
  venueId: string;
  venueName: string;
  dropRef?: string;
}): Promise<boolean> {
  try {
    const path = `/api/rounds/${encodeURIComponent(input.code)}`;
    const joinRes = await roundJsonRequest(path, input.identity, {
      action: "join",
      handle: input.handle,
    });
    // Join may 409 if already a member — still attempt addStop (idempotent join).
    // Other join failures must not call addStop or pretend the stop landed.
    if (!joinRes.ok && joinRes.status !== 409) {
      return false;
    }
    const res = await roundJsonRequest(
      path,
      input.identity,
      {
        action: "addStop",
        handle: input.handle,
        venueId: input.venueId,
        venueName: input.venueName,
        ...(input.dropRef ? { dropRef: input.dropRef } : {}),
      },
    );
    return res.ok;
  } catch {
    return false;
  }
}

function pintDropId(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  const id = (value as { id?: unknown }).id;
  return typeof id === "string" ? id : undefined;
}

export async function appendPintDropStopToActiveRound(input: {
  round: RoundAppendSnapshot | null;
  currentUserId: () => string | null;
  venueId: string;
  venueName: string;
  drop: unknown;
}): Promise<boolean> {
  const round = input.round;
  if (!round) return false;
  const completion = await runRoundMutationForCurrentUser(
    round.identity,
    input.currentUserId,
    () =>
      appendStopToActiveRound({
        identity: round.identity,
        code: round.code,
        handle: round.handle,
        venueId: input.venueId,
        venueName: input.venueName,
        dropRef: pintDropId(input.drop),
      }),
  );
  return completion.current && completion.value;
}
