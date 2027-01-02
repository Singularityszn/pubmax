import { useEffect, useState } from "react";

import { isPlanInviteRsvpSummary, type PlanInviteRsvpSummary } from "@/lib/planInvite";
import { discardBody } from "@/lib/responseBody";

const REPLIES_EVERY_MS = 15_000;

/** Who has replied, read again while the host is looking. A failed read keeps the last answer. */
export function usePlanInviteReplies(inviteToken: string): PlanInviteRsvpSummary | null {
  const [replies, setReplies] = useState<PlanInviteRsvpSummary | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const read = async () => {
      if (document.visibilityState === "hidden") return;
      try {
        const response = await fetch(`/api/invite/${encodeURIComponent(inviteToken)}/rsvp`, { cache: "no-store", signal: controller.signal });
        if (!response.ok) return discardBody(response);
        const { summary } = await response.json() as { summary?: unknown };
        if (!controller.signal.aborted && isPlanInviteRsvpSummary(summary)) setReplies(summary);
      } catch {
        // The next read asks again.
      }
    };
    void read();
    const timer = setInterval(() => void read(), REPLIES_EVERY_MS);
    return () => { clearInterval(timer); controller.abort(); };
  }, [inviteToken]);
  return replies;
}
