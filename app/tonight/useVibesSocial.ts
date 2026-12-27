"use client";

import { useEffect, useState } from "react";
import { authedActionFetch, compositeActionSignal } from "@/lib/authedFetch";
import { MATE_NAMES_PATH, parseMateNames } from "@/lib/matesBoard";
import { parseOpenCrawlListing, type OpenCrawlListing } from "@/lib/openCrawl";
import { OPEN_TO_NEW_PEOPLE_CHANGED } from "@/lib/openToNewPeople";
import { vibesRead } from "./useVibesNights";

export function useVibesSocial(userId: string | null) {
  const [social, setSocial] = useState<{ userId: string | null; mates: string[]; crawls: OpenCrawlListing[]; failed: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const signal = compositeActionSignal([controller.signal, AbortSignal.timeout(8_000)]);
    void Promise.allSettled([
      userId ? vibesRead(MATE_NAMES_PATH, signal) : Promise.resolve(null),
      authedActionFetch("/api/open-crawls", { signal, cache: "no-store" }, { requiresIdentity: Boolean(userId) }).then(async (response) => {
        if (!response.ok) throw new Error("Could not read open crawls");
        return response.json() as Promise<unknown>;
      }),
    ]).then(([board, open]) => {
      if (controller.signal.aborted) return;
      const mates = board.status === "fulfilled" ? parseMateNames(board.value) : null;
      const body = open.status === "fulfilled" ? open.value as { status?: string; crawls?: unknown[] } : null;
      const rows = Array.isArray(body?.crawls) ? body.crawls : null;
      const crawls = (rows ?? []).map(parseOpenCrawlListing).filter((row): row is OpenCrawlListing => row !== null);
      const available = body?.status === "ready" || (!userId && body?.status === "preview");
      setSocial({
        userId, mates: mates?.rows.filter((row) => !row.self).map((row) => row.handle.toLowerCase()) ?? [], crawls,
        failed: (Boolean(userId) && !mates) || !available || rows?.length !== crawls.length,
      });
    });
    const refresh = () => {
      controller.abort();
      setSocial(null);
      setAttempt((value) => value + 1);
    };
    window.addEventListener(OPEN_TO_NEW_PEOPLE_CHANGED, refresh);
    window.addEventListener("pubmax:device-identity-changed", refresh);
    return () => {
      controller.abort();
      window.removeEventListener(OPEN_TO_NEW_PEOPLE_CHANGED, refresh);
      window.removeEventListener("pubmax:device-identity-changed", refresh);
    };
  }, [userId, attempt]);

  return { social, socialPending: social?.userId !== userId, retrySocial: () => { setSocial(null); setAttempt((value) => value + 1); } };
}
