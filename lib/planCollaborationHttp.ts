import { publicApiError } from "@/lib/apiError";
import type { PlanCollaborationError } from "@/lib/planCollaborationStore";

export function collaborationIdempotencyKey(request: Request, body: Record<string, unknown>): string {
  return request.headers.get("idempotency-key")?.trim() || (typeof body.idempotencyKey === "string" ? body.idempotencyKey.trim() : "");
}

const failures = {
  invalid: [400, "That didn't work. Try again."],
  forbidden: [403, "You can't do that on this plan."],
  not_found: [404, "That's no longer here."],
  expired: [410, "That has expired. Open the plan again."],
  revoked: [409, "That access was removed."],
  replayed: [409, "That has already been used."],
  conflict: [409, "The plan changed. Check it and try again.", true],
  account_conflict: [409, "You're already in this plan."],
  constraints_unresolved: [409, "Some of the group's must-haves still need checking."],
  start_changed: [409, "The plan changed. Check the new start before you accept."],
  error: [503, "Couldn't save that. Try again.", true],
} satisfies Record<PlanCollaborationError, [status: number, message: string, retryable?: boolean]>;

export function collaborationErrorResponse(error: PlanCollaborationError): Response {
  const [status, message, retryable] = failures[error];
  return publicApiError(message, `PLAN_COLLAB_${error.toUpperCase()}`, status, { retryable });
}
