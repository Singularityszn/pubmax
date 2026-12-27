import { useEffect, useState } from "react";
import type { CityId } from "@/lib/cities";
import type { PlanVenueOption } from "@/lib/planVenueOptions";
import { isPlannablePubId } from "@/lib/repeatNight";
import { discardBody } from "@/lib/responseBody";

type Answer = { url: string; pubs: PlanVenueOption[] | null };

/** City repeats stay in that city. On a manual search miss, look across both public lists. */
export function usePlanPubSearch(query: string, city?: CityId) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [attempt, setAttempt] = useState(0);
  const text = query.trim();
  const scope = city ? "city=" + city : "scope=pub-comparison";
  const url = text.length >= 2 ? "/api/venue-search?q=" + encodeURIComponent(text) + "&" + scope : "";
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(url, { signal });
        if (!response.ok) {
          discardBody(response);
          throw new Error("Pub search unavailable");
        }
        const { venues } = await response.json() as { venues: { id: string; name: string; area?: string }[] };
        const pubs = venues.filter(({ id }) => isPlannablePubId(id))
          .map(({ id, name, area }) => ({ id, name, address: area }));
        if (!signal.aborted) setAnswer({ url, pubs });
      } catch {
        if (!signal.aborted) setAnswer({ url, pubs: null });
      }
    }, 220);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [url, attempt]);

  const current = url && answer?.url === url ? answer : null;
  return {
    pubs: current?.pubs ?? [],
    loading: Boolean(url && !current),
    failed: current?.pubs === null,
    retry: () => { setAnswer(null); setAttempt((value) => value + 1); },
  };
}
