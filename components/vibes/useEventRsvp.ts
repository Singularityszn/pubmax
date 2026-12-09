"use client";

import { useEffect, useLayoutEffect, useReducer, useRef } from "react";
import { useAuth } from "@/components/auth/authContext";
import { listingOccurrenceKey, transitionListingRsvp, type ListingOccurrence, type ListingRsvpEvent, type ListingRsvpState, type ListingRsvpStatus, type ListingRsvpSummary } from "@/lib/listingRsvp";

export function useEventRsvp(occurrence: ListingOccurrence) {
  const { session } = useAuth();
  const token = session?.access_token;
  const scope = JSON.stringify([session?.user.id, token, listingOccurrenceKey(occurrence)]);
  const current = useRef(scope);
  useLayoutEffect(() => { current.current = scope; }, [scope]);
  const [scoped, dispatch] = useReducer((state: { scope: string; value: ListingRsvpState },
    action: { scope: string; event: ListingRsvpEvent }) => ({
    scope: action.scope,
    value: transitionListingRsvp(state.scope === action.scope ? state.value : { phase: "loading" }, action.event),
  }), { scope, value: { phase: "loading" } });
  const state = scoped.scope === scope ? scoped.value : { phase: "loading" as const };
  const busy = useRef(false);
  const encoded = JSON.stringify(occurrence);

  useEffect(() => {
    const controller = new AbortController();
    if (!token) return;
    const query = encodeURIComponent(`[${encoded}]`);
    void (async () => {
      try {
        const response = await fetch(`/api/listing-rsvps?occurrences=${query}`, {
          headers: { Authorization: `Bearer ${token}` }, signal: controller.signal,
        });
        const body = await response.json();
        if (!response.ok || !body.summaries?.[0]) throw new Error(body.error ?? "Could not check this listing.");
        if (!controller.signal.aborted && current.current === scope) dispatch({ scope, event: { type: "received", summary: body.summaries[0] } });
      } catch (error) {
        if (!controller.signal.aborted && current.current === scope) dispatch({ scope, event: { type: "failed", message: error instanceof Error ? error.message : "Could not check this listing." } });
      }
    })();
    return () => controller.abort();
  }, [encoded, scope, token]);

  async function setStatus(status: ListingRsvpStatus) {
    if (!token || busy.current || state.phase === "loading") return;
    busy.current = true;
    dispatch({ scope, event: { type: "save" } });
    try {
      const response = await fetch("/api/listing-rsvps", { method: "PUT",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ occurrence, status }),
      });
      const body = await response.json() as { summary?: ListingRsvpSummary; error?: string };
      if (!response.ok || !body.summary) throw new Error(body.error ?? "Could not save your answer.");
      if (current.current === scope) dispatch({ scope, event: { type: "received", summary: body.summary } });
    } catch (error) {
      if (current.current === scope) dispatch({ scope, event: { type: "failed", message: error instanceof Error ? error.message : "Could not save your answer." } });
    } finally { busy.current = false; }
  }
  return { state, setStatus, signedIn: Boolean(token) };
}
