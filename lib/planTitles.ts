export const DEFAULT_PLAN_COMPOSER_TITLE = "Our night out";
export const DEFAULT_PLAN_SHORTLIST_TITLE = "Group night";
export const USUAL_LOT_PLAN_TITLE = "Usual lot · tonight";
export const CHEAP_ROUND_PLAN_TITLE = "Cheap round tonight";

const DEFAULT_PLAN_TITLES: ReadonlySet<string> = new Set([
  // Saved drafts still carry the first of these.
  "Tonight, sorted", DEFAULT_PLAN_COMPOSER_TITLE, DEFAULT_PLAN_SHORTLIST_TITLE, USUAL_LOT_PLAN_TITLE, CHEAP_ROUND_PLAN_TITLE,
]);

/** A known default that says nothing about its night. Any other title stays, even one the app suggested. */
export function isDefaultPlanTitle(title: string): boolean {
  return DEFAULT_PLAN_TITLES.has(title);
}
