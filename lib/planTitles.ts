export const DEFAULT_PLAN_COMPOSER_TITLE = "Our night out";
/** Account removal clears the original name but keeps the shared route. */
export function planDisplayTitle(title: string): string {
  return title === "Deleted user" ? DEFAULT_PLAN_COMPOSER_TITLE : title;
}

// The default until December 2026. Saved drafts still carry it.
const EARLIER_PLAN_COMPOSER_TITLE = "Tonight, sorted";
export const DEFAULT_PLAN_SHORTLIST_TITLE = "Group night";
export const USUAL_LOT_PLAN_TITLE = "Friends · tonight";
// Saved plans still carry it.
const EARLIER_USUAL_LOT_PLAN_TITLE = "Usual lot · tonight";
export const CHEAP_ROUND_PLAN_TITLE = "Cheap round tonight";

const DEFAULT_PLAN_TITLES: ReadonlySet<string> = new Set([
  EARLIER_PLAN_COMPOSER_TITLE, DEFAULT_PLAN_COMPOSER_TITLE, DEFAULT_PLAN_SHORTLIST_TITLE, USUAL_LOT_PLAN_TITLE, EARLIER_USUAL_LOT_PLAN_TITLE, CHEAP_ROUND_PLAN_TITLE,
]);

/** The title a person gave their own crawl, rather than the one the composer starts with. */
export function isOwnCrawlTitle(title: string): boolean {
  return Boolean(title.trim()) && title !== DEFAULT_PLAN_COMPOSER_TITLE && title !== EARLIER_PLAN_COMPOSER_TITLE;
}

/** A known default that says nothing about its night. Any other title stays, even one the app suggested. */
export function isDefaultPlanTitle(title: string): boolean {
  return DEFAULT_PLAN_TITLES.has(title);
}
