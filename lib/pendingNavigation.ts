import type { Route } from "next";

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
 * Put an answer in this page's address without asking the server for the page.
 * Next follows a plain history write and discards any navigation in flight. So
 * while the reader is on the way elsewhere, the write carries Next's own state,
 * which Next ignores: their tap wins, and Back still opens the answer.
 */
export function replaceAnswerUrl(href: Route): void {
  if (destination !== null && destination !== withoutHash(window.location.href)) {
    window.history.replaceState(window.history.state, "", href);
    return;
  }
  window.history.replaceState(null, "", href);
  destination = null;
}

/** The reader tapped for an answer on this page, so discard any navigation still in flight. */
export function stayOnPage(): void {
  window.history.replaceState(null, "", window.location.href);
  destination = null;
}
