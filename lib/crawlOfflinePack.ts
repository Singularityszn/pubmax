// The crawl offline pack, browser half. When a crawl screen knows its stops,
// it asks the service worker to save each stop's public pub page, so the stop
// still reads with no signal (public/sw-crawl-pack.js owns the saving and the
// bounds). The worker answers with the stops it holds in full.
//
// It sends the venue ids and the plan's id: no crew, no position. The worker
// fetches each page without cookies, so what lands in Cache Storage is the page
// any stranger gets. The plan's page then reads this member's own copy
// (lib/planDeviceCopy.ts), which never passes through the worker.

export const CRAWL_OFFLINE_PACK_MESSAGE = "pubmax:crawl-offline-pack";
const CRAWL_OFFLINE_PACK_RESULT = "pubmax:crawl-offline-pack-result";
export const CRAWL_OFFLINE_PACK_MAX_STOPS = 12;

const VENUE_ID = /^[a-z0-9][a-z0-9-]{0,119}$/;

export type CrawlOfflinePackMessage = {
  type: typeof CRAWL_OFFLINE_PACK_MESSAGE;
  venueIds: string[];
  planId: string;
};

/** The message for these stops, or null when no stop has a usable id. */
export function crawlOfflinePackMessage(
  venueIds: readonly string[],
  planId: string,
): CrawlOfflinePackMessage | null {
  const ids = [...new Set(venueIds.filter((id) => VENUE_ID.test(id)))].slice(
    0,
    CRAWL_OFFLINE_PACK_MAX_STOPS,
  );
  return ids.length > 0 ? { type: CRAWL_OFFLINE_PACK_MESSAGE, venueIds: ids, planId } : null;
}

const ids = (value: unknown): string[] => Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];

export type CrawlPackAnswer = {
  /** The stops that the worker holds in full. */
  saved: string[];
  /** The stops with no pub page any more. Another try cannot save them. */
  gone: string[];
  /** The plan's own page is held in full. */
  plan: boolean;
};

/** The worker's answer for these stops, or null when the message answers something else. */
export function crawlPackAnswer(venueIds: readonly string[], planId: string, data: unknown): CrawlPackAnswer | null {
  const asked = crawlOfflinePackMessage(venueIds, planId)?.venueIds.join();
  const answer = data as { type?: unknown; venueIds?: unknown; saved?: unknown; gone?: unknown; planId?: unknown; plan?: unknown } | null;
  if (answer?.type !== CRAWL_OFFLINE_PACK_RESULT || !Array.isArray(answer.venueIds)
    || answer.planId !== planId || answer.venueIds.join() !== asked || !Array.isArray(answer.saved)) return null;
  return { saved: ids(answer.saved), gone: ids(answer.gone), plan: answer.plan === true };
}

type PackWorker = { postMessage: (message: unknown) => void };
type PackNavigator = {
  serviceWorker?: { controller?: PackWorker | null };
  connection?: { saveData?: boolean };
};

/**
 * Ask the worker to save the pack: the one that controls this page, unless the
 * caller names another. False when nothing was sent: there is no worker, the
 * reader turned data saver on, or no stop has an id.
 */
export function requestCrawlOfflinePack(
  venueIds: readonly string[],
  planId: string,
  nav: PackNavigator | undefined = typeof navigator === "undefined"
    ? undefined
    : (navigator as unknown as PackNavigator),
  worker: PackWorker | null | undefined = nav?.serviceWorker?.controller,
): boolean {
  if (!worker || nav?.connection?.saveData === true) return false;
  const message = crawlOfflinePackMessage(venueIds, planId);
  if (!message) return false;
  try {
    worker.postMessage(message);
    return true;
  } catch {
    return false;
  }
}
