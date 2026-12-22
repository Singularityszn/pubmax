"use client";

import { useCallback, useEffect, useState } from "react";

import { crawlPackAnswer, requestCrawlOfflinePack, type CrawlPackAnswer } from "@/lib/crawlOfflinePack";

// A normal crawl is about 1 MB to fetch. With no answer after this long the
// stops count as not saved, and a later answer still corrects that.
const ANSWER_WITHIN_MS = 60_000;
/** The page counts as quiet when nothing has finished loading for this long. */
export const QUIET_FOR_MS = 4_000;

export type CrawlOfflineGap = {
  missed: number;
  total: number;
  dataSaver: boolean;
  /** Null when another try cannot help: no service worker here, data saver is on, or the pubs are gone. */
  retry: (() => void) | null;
};

/**
 * Runs `run` once the page has loaded, nothing more has arrived for a while and
 * the browser is idle, so the saving never competes with what the person waits for.
 */
function afterPageIsQuiet(run: () => void): () => void {
  let timer = 0;
  let idle = 0;
  const wait = () => {
    window.clearTimeout(timer);
    if (idle) window.cancelIdleCallback(idle);
    idle = 0;
    if (document.readyState !== "complete") return;
    timer = window.setTimeout(() => {
      if (typeof window.requestIdleCallback === "function") idle = window.requestIdleCallback(done);
      else done();
    }, QUIET_FOR_MS);
  };
  const arrivals = new PerformanceObserver(wait);
  const stop = () => {
    window.clearTimeout(timer);
    if (idle) window.cancelIdleCallback(idle);
    arrivals.disconnect();
    window.removeEventListener("load", wait);
  };
  const done = () => {
    stop();
    run();
  };
  arrivals.observe({ type: "resource" });
  window.addEventListener("load", wait);
  wait();
  return stop;
}

/**
 * The crawl offline pack, from the crawl screen: once the stops are known and
 * the page is quiet, ask the worker to save the plan's page and each stop's pub page, so the crawl
 * still reads in a basement or on the Tube. Keyed on the ids alone, so a
 * check-in or a cursor move sends nothing. Returns the stops that will not open
 * without signal, or null while the worker is still saving and when every stop
 * is saved.
 *
 * On a first visit no worker controls the page yet: registration runs after
 * load, so the first ask finds no controller. The screen therefore asks again
 * whenever control changes (that first claim, or a worker update), without
 * waiting for the stops to change. A page that is still loading at that first
 * claim is left out and hears of no change, so with no controller the screen
 * asks the active worker itself. Data saver is checked on every ask.
 */
export function useCrawlOfflinePack(venueIds: readonly string[], planId: string): CrawlOfflineGap | null {
  const stopIds = venueIds.join(",");
  const [answer, setAnswer] = useState<(CrawlPackAnswer & { stopIds: string; dataSaver: boolean; canRetry: boolean }) | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!stopIds) return undefined;
    const ids = stopIds.split(",");
    const workers = navigator.serviceWorker as ServiceWorkerContainer | undefined;
    const dataSaver = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData === true;
    const canRetry = Boolean(workers) && !dataSaver;
    const settle = (result: CrawlPackAnswer) => setAnswer({ stopIds, ...result, dataSaver, canRetry });
    let answered = false;
    let silence = 0;
    const listen = () => {
      if (answered) return;
      window.clearTimeout(silence);
      silence = window.setTimeout(() => settle({ saved: [], gone: [], plan: false }), canRetry ? ANSWER_WITHIN_MS : 0);
    };
    const onMessage = ({ data }: MessageEvent) => {
      const result = crawlPackAnswer(ids, planId, data);
      if (!result) return;
      answered = true;
      window.clearTimeout(silence);
      settle(result);
    };
    // A person who pressed Try again is waiting for the saving itself.
    let quiet = attempt > 0;
    let open = true;
    const ask = () => {
      if (!quiet) return;
      if (workers && !workers.controller) {
        void workers.ready.then(({ active }) => {
          if (open && !workers.controller && requestCrawlOfflinePack(ids, planId, undefined, active)) listen();
        });
      } else if (requestCrawlOfflinePack(ids, planId)) listen();
    };
    listen();
    workers?.addEventListener("message", onMessage);
    workers?.addEventListener("controllerchange", ask);
    const stopWaiting = quiet || !canRetry ? undefined : afterPageIsQuiet(() => { quiet = true; ask(); });
    ask();
    return () => {
      open = false;
      stopWaiting?.();
      window.clearTimeout(silence);
      workers?.removeEventListener("message", onMessage);
      workers?.removeEventListener("controllerchange", ask);
    };
  }, [stopIds, planId, attempt]);

  const retry = useCallback(() => {
    setAnswer(null);
    setAttempt((count) => count + 1);
  }, []);
  if (!stopIds || answer?.stopIds !== stopIds) return null;
  const missed = venueIds.filter((id) => !answer.saved.includes(id));
  const canHelp = answer.canRetry && (!answer.plan || missed.some((id) => !answer.gone.includes(id)));
  return missed.length === 0 && answer.plan ? null
    : { missed: missed.length, total: venueIds.length, dataSaver: answer.dataSaver, retry: canHelp ? retry : null };
}
