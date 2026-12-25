import { semanticAskRequest } from "@/lib/ask/requestPolicy";
import {
  DEFAULT_GROUP_SIZE,
  conciergeConstraintsInText,
  defaultKnownAreas,
} from "@/lib/concierge/intentPolicy";
import type { ConciergeIntent } from "@/lib/concierge/rank";

/** Read a free-text night request with the rules in intentPolicy. No model call. */
export function parseConciergeIntent(text: string): ConciergeIntent {
  const clipped = semanticAskRequest(text.slice(0, 500), false);
  const constraints = conciergeConstraintsInText(clipped, defaultKnownAreas());
  return { ...constraints, groupSize: constraints.groupSize ?? DEFAULT_GROUP_SIZE };
}
