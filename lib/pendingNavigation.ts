import type { Route } from "next";
import type { useRouter } from "next/navigation";

let destination: string | null = null;

const withoutHash = (url: string): string => {
  const { pathname, search } = new URL(url, window.location.href);
  return pathname + search;
};

/** Next calls this when any link, push, replace or Back starts, before the destination downloads. */
export function noteNavigationStart(url: string): void {
  destination = withoutHash(url);
}

/**
 * Put a late answer in this page's address. A router replace discards any
 * navigation in flight, so while the reader is on the way elsewhere only the
 * history entry changes: their tap wins, and Back still opens the answer.
 */
export function replaceAnswerUrl(
  router: Pick<ReturnType<typeof useRouter>, "replace">,
  href: Route,
): void {
  if (destination !== null && destination !== withoutHash(window.location.href)) {
    // Next's own state object keeps this write out of the router queue.
    window.history.replaceState(window.history.state, "", href);
    return;
  }
  router.replace<string>(href, { scroll: false });
  // This write is not the reader leaving, so a newer answer may replace it.
  destination = null;
}
