// Device keys a saved plan keeps. They live here, with no other code, so the
// Plan form's early recovery probe can name them without loading their owners.
// Owners: lib/activePlan.ts, lib/planChatSent.ts and lib/planReportLine.ts.

export const ACTIVE_PLAN_KEY = "pubmax_active_plan";
/** Same-tab notice that the active Plan changed. */
export const ACTIVE_PLAN_CHANGE_EVENT = "pubmax:active-plan";
export const PLAN_CHAT_SENT_KEY = "pubmax:plan-chat-sent:v1";
export const PLAN_REPORT_LINE_PREFIX = "pubmax:plan-report-line:";
