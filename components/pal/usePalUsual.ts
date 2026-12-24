"use client";

import { useCallback, useEffect, useState } from "react";

import { authedActionFetch } from "@/lib/authedFetch";
import { palUsualLines } from "@/lib/palNightAsk";
import type { PubPalMemory } from "@/lib/pubPal";

export type PalUsual =
  | { status: "loading" | "failed" }
  | { status: "ready"; lines: ReturnType<typeof palUsualLines> };

/**
 * The confirmed preferences of one account, read when a Pal surface opens.
 * Mount it under a key of the account, so one account's lines never show to another.
 */
export function usePalUsual(): { usual: PalUsual; retry: () => void } {
  const [usual, setUsual] = useState<PalUsual>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void authedActionFetch("/api/pub-pal/memories", { signal: controller.signal }, { requiresIdentity: true })
      .then(async (response) => {
        if (!response.ok) throw new Error("Pal memory is unavailable.");
        const body = (await response.json()) as { memories?: PubPalMemory[] };
        if (!controller.signal.aborted) setUsual({ status: "ready", lines: palUsualLines(body.memories ?? []) });
      })
      .catch(() => {
        if (!controller.signal.aborted) setUsual({ status: "failed" });
      });
    return () => controller.abort();
  }, [attempt]);
  const retry = useCallback(() => {
    setUsual({ status: "loading" });
    setAttempt((current) => current + 1);
  }, []);
  return { usual, retry };
}
