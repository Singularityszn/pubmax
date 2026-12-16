"use client";

import { useEffect, useState } from "react";
import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import type { PubComparisonCatalogue, PubComparisonRequest, PubComparisonResponse } from "@/lib/pubComparison";

export function usePubComparisonCatalogue(venueKey: string | null) {
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<{
    venueKey: string; attempt: number; catalogue?: PubComparisonCatalogue; error?: string;
  } | null>(null);
  useEffect(() => {
    if (venueKey === null) return;
    const controller = new AbortController();
    const query = venueKey ? `?venues=${encodeURIComponent(venueKey)}` : "";
    void fetch(`/api/pub-comparison${query}`, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(errorMessageFrom(body, "Could not read the listed drinks."));
        if (!controller.signal.aborted) setAnswer({ venueKey, attempt, catalogue: body });
      }).catch((cause: unknown) => {
        if (!controller.signal.aborted) setAnswer({ venueKey, attempt, error: offlineOrMessage(
          cause instanceof Error ? cause.message : "Could not read the listed drinks. Try again.",
        ) });
      });
    return () => controller.abort();
  }, [venueKey, attempt]);
  const current = answer?.venueKey === venueKey && answer.attempt === attempt ? answer : null;
  return { catalogue: current?.catalogue, error: current?.error, retry: () => setAttempt((value) => value + 1) };
}

export async function fetchPubComparison(request: PubComparisonRequest, signal: AbortSignal): Promise<PubComparisonResponse> {
  const response = await fetch("/api/pub-comparison", {
    method: "POST", headers: { "content-type": "application/json" }, cache: "no-store",
    body: JSON.stringify(request), signal,
  });
  const body = await response.json();
  if (!response.ok) throw new Error(errorMessageFrom(body, "Could not compare this order."));
  return body;
}
