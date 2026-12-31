import type { Route } from "next";
import type { useRouter } from "next/navigation";

import { samePathWithQuery } from "@/lib/appLink";

let destination: string | null = null;
/** The last answer address given to the router, until any later navigation takes its place. */
let written: string | null = null;

const addressOf = (url: string): string => {
  const { pathname, searchParams } = new URL(url, window.location.href);
  searchParams.sort();
  return `${pathname}?${searchParams}`;
};

/** Next calls this when any link, push, replace or Back starts, before the destination downloads. */
export function noteNavigationStart(url: string): void {
  destination = addressOf(url);
  written = null;
}

/**
 * Put a late answer in this page's address. A router replace discards any
 * navigation in flight, so while the reader is on the way elsewhere only the
 * history entry changes: their tap wins, and Back still opens the answer.
 * An address that already holds the answer stays as it is. A replace would ask
 * for the page again, and Next answers a refused or mismatched reply with a full
 * load, which would run this again without end. The exception is an earlier
 * answer for another address that is still on its way: one replace supersedes it.
 */
export function replaceAnswerUrl(
  router: Pick<ReturnType<typeof useRouter>, "replace">,
  href: Route,
): void {
  const here = addressOf(window.location.href);
  const answer = addressOf(href);
  if (answer === here && (written === null || written === here)) return;
  if (destination !== null && destination !== here) {
    // Next's own state object keeps this write out of the router queue.
    window.history.replaceState(window.history.state, "", href);
    return;
  }
  router.replace<string>(href, { scroll: false });
  // This write is not the reader leaving, so a newer answer may replace it.
  destination = null;
  written = answer;
}

/** The reader picked an area on this page. That tap is newer than a page still on its way, so cancel that page. */
export function stayOnPage(router: Pick<ReturnType<typeof useRouter>, "replace">): void {
  const here = addressOf(window.location.href);
  const pending = destination ?? written;
  if (pending === null || pending === here) return;
  router.replace<string>(samePathWithQuery(window.location.pathname, window.location.search.slice(1)), { scroll: false });
  destination = null;
  written = here;
}
