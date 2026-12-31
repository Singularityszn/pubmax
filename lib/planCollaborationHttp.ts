import { publicApiError, type PublicApiError } from "@/lib/apiError";
import type { PlanCollaborationError } from "@/lib/planCollaborationStore";

export function collaborationIdempotencyKey(request: Request, body: Record<string, unknown>): string {
  return request.headers.get("idempotency-key")?.trim() || (typeof body.idempotencyKey === "string" ? body.idempotencyKey.trim() : "");
}

function collaborationError(error: PlanCollaborationError): { body: PublicApiError; status: number } {
  const status = error === "not_found" ? 404
    : error === "forbidden" ? 403
      : error === "expired" ? 410
        : ["replayed", "revoked", "conflict", "account_conflict", "constraints_unresolved", "start_changed"].includes(error) ? 409
          : error === "error" ? 503
            : 400;
  const message = error === "start_changed" ? "The plan changed. Check the new start before you accept."
    : error === "constraints_unresolved" ? "Some of the group's must-haves still need checking."
    : error === "replayed" ? "That has already been used."
      : error === "expired" ? "That has expired. Open the plan again."
        : error === "revoked" ? "That access was removed."
          : error === "forbidden" ? "You can't do that on this plan."
            : error === "not_found" ? "That's no longer here."
              : error === "account_conflict" ? "You're already in this plan."
                : error === "conflict" ? "The plan changed. Check it and try again."
                : error === "error" ? "Couldn't save that. Try again."
                  : "That didn't work. Try again.";
  return { body: { error: message, code: `PLAN_COLLAB_${error.toUpperCase()}`, retryable: error === "error" || error === "conflict" }, status };
}

export function collaborationErrorResponse(error: PlanCollaborationError): Response {
  const failure = collaborationError(error);
  return publicApiError(
    failure.body.error,
    failure.body.code,
    failure.status,
    { retryable: failure.body.retryable, details: failure.body.details },
  );
}
