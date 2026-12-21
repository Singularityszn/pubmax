"use client";

import { useCallback, useEffect, useState } from "react";

import { requestCrawlOfflinePack, savedCrawlStops } from "@/lib/crawlOfflinePack";

// A normal crawl is about 1 MB to fetch. With no answer after this long the
// stops count as not saved, and a later answer still corrects that.
const ANSWER_WITHIN_MS = 60_000;

export type CrawlOfflineGap = {
  missed: number;
  total: number;
  dataSaver: boolean;
  /** Null when another try cannot help: no service worker here, or data saver is on. */
  retry: (() => void) | null;
};

/**
 * The crawl offline pack, from the crawl screen: once the stops are known, ask
 * the worker to save each stop's pub page, so the crawl still reads in a
 * basement or on the Tube. Keyed on the ids alone, so a check-in or a cursor
 * move sends nothing. Returns the stops that will not open without signal, or
 * null while the worker is still saving and when every stop is saved.
 *
 * On a first visit no worker controls the page yet: registration runs after
 * load, so the first ask finds no controller. The screen therefore asks again
 * whenever control changes (that first claim, or a worker update), without
 * waiting for the stops to change. Data saver is checked on every ask.
 */
export function useCrawlOfflinePack(venueIds: readonly string[]): CrawlOfflineGap | null {
  const stopIds = venueIds.join(",");
  const [answer, setAnswer] = useState<{ stopIds: string; saved: string[]; dataSaver: boolean; canRetry: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!stopIds) return undefined;
    const ids = stopIds.split(",");
    const workers = navigator.serviceWorker as ServiceWorkerContainer | undefined;
    const dataSaver = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData === true;
    const canRetry = Boolean(workers) && !dataSaver;
    const settle = (saved: string[]) => setAnswer({ stopIds, saved, dataSaver, canRetry });
    const silence = window.setTimeout(() => settle([]), canRetry ? ANSWER_WITHIN_MS : 0);
    const onMessage = ({ data }: MessageEvent) => {
      const saved = savedCrawlStops(ids, data);
      if (!saved) return;
      window.clearTimeout(silence);
      settle(saved);
    };
    const onControllerChange = () => {
      requestCrawlOfflinePack(ids);
    };
    workers?.addEventListener("message", onMessage);
    workers?.addEventListener("controllerchange", onControllerChange);
    requestCrawlOfflinePack(ids);
    return () => {
      window.clearTimeout(silence);
      workers?.removeEventListener("message", onMessage);
      workers?.removeEventListener("controllerchange", onControllerChange);
    };
  }, [stopIds, attempt]);

  const retry = useCallback(() => {
    setAnswer(null);
    setAttempt((count) => count + 1);
  }, []);
  if (!stopIds || answer?.stopIds !== stopIds) return null;
  const missed = venueIds.filter((id) => !answer.saved.includes(id)).length;
  return missed === 0 ? null
    : { missed, total: venueIds.length, dataSaver: answer.dataSaver, retry: answer.canRetry ? retry : null };
}
