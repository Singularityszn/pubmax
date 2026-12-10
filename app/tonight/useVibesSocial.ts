"use client";

import { useEffect, useState } from "react";
import { authedActionFetch } from "@/lib/authedFetch";
import { parseMatesBoard } from "@/lib/matesBoard";
import { parseOpenCrawlListing, type OpenCrawlListing } from "@/lib/openCrawl";
import { OPEN_TO_NEW_PEOPLE_CHANGED } from "@/lib/openToNewPeople";
import { vibesRead } from "./useVibesNights";

export function useVibesSocial(userId: string | null) {
  const [social, setSocial] = useState<{ userId: string | null; mates: string[]; crawls: OpenCrawlListing[]; failed: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.allSettled([
      userId ? vibesRead("/api/social/mates-board", controller.signal) : Promise.resolve(null),
      authedActionFetch("/api/open-crawls", { signal: controller.signal, cache: "no-store" }, { requiresIdentity: Boolean(userId) }).then(async (response) => {
        if (!response.ok) throw new Error("Could not read open crawls");
        return response.json() as Promise<unknown>;
      }),
    ]).then(([board, open]) => {
      if (controller.signal.aborted) return;
      const mates = board.status === "fulfilled" ? parseMatesBoard(board.value) : null;
      const body = open.status === "fulfilled" ? open.value as { status?: string; crawls?: unknown[] } : null;
      const crawls = body && ["ready", "preview"].includes(body.status ?? "") && Array.isArray(body.crawls) ? body.crawls.map(parseOpenCrawlListing).filter((row): row is OpenCrawlListing => row !== null) : [];
      setSocial({ userId, mates: mates?.rows.filter((row) => !row.self).map((row) => row.handle.toLowerCase()) ?? [], crawls,
        failed: (Boolean(userId) && !mates) || !body || !["ready", "preview"].includes(body.status ?? "") });
    }).catch(() => undefined);
    const refresh = () => {
      controller.abort();
      setSocial(null);
      setAttempt((value) => value + 1);
    };
    const onVisible = () => { if (document.visibilityState === "visible") refresh(); };
    window.addEventListener(OPEN_TO_NEW_PEOPLE_CHANGED, refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("pubmax:device-identity-changed", refresh);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      controller.abort();
      window.removeEventListener(OPEN_TO_NEW_PEOPLE_CHANGED, refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pubmax:device-identity-changed", refresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [userId, attempt]);

  return { social, socialPending: social?.userId !== userId, retrySocial: () => setAttempt((value) => value + 1) };
}
