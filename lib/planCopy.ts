// The words the planner prints, written down once so the /plan page, the
// phone map's planner sheet and the map's own door say the same thing.
//
// Plain beats clever here (UX audit P2-B, 16 Oct 2026): every way in and the
// planner itself use one name, and the thing it makes is a plan. "Describe the outing", "Sort it" and "Guide me
// instead" were retired for these.

/** The planner's heading, and the name of the map control that opens it. */
export const PLAN_HEADING = "Plan a night";

/** The accessible name of the free-text field every planner ask uses. */
export const PLAN_FIELD_LABEL = "Where, how many, what budget";

/** The one painted action on /plan's describe-first form. */
export const PLAN_SUBMIT_LABEL = "Plan it";

/** The same action once a route is already on the page. */
export const PLAN_RESUBMIT_LABEL = "Plan it again";

/** The submit action on the new crawl builder. */
export const PLAN_CREATE_SAVE_LABEL = "Create & get invite link";
/** The same button while the crawl has no pub. It takes the reader to the pub search. */
export const PLAN_CREATE_NEEDS_PUB_LABEL = "Add a pub to create it";
export const PLAN_CREATE_SAVING_LABEL = "Saving plan…";

/** The quiet way into the step-by-step form instead of typing. */
export const PLAN_STEP_BY_STEP_LABEL = "Step by step";

/**
 * Beside the time choices an area cannot meet. A time needs listed opening
 * hours at every stop (lib/planAreaHours.ts).
 */
export const PLAN_TIME_NONE_LINE = "Opening hours are only checked at some pubs here, so we can't plan by time yet.";
export const PLAN_TIME_SOME_LINE = "Opening hours are only checked at some pubs here, so some times can't be planned yet.";

/**
 * What the held Stop 1 card prints while its name is unresolved. The venue may
 * not be a pub at all (the index only lists pubs), so the card does not say so.
 */
export const UNRESOLVED_ACCEPTED_STOP_LABEL = "Your chosen place";
