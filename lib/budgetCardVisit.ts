import { settleMapLocationAsk } from "@/lib/mapLocationPrompt";
import { locationAllowsInterruptivePrompt } from "@/lib/promptBudget";

const KEY = "pubmax:budget-card-visit:v1";
let shown = false;

function budgetCardShown(): boolean {
  if (shown) return true;
  try {
    return window.sessionStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
}

/** The budget card offers location, so it is the visit's location question and its one popup. */
export function noteBudgetCardShown(): void {
  shown = true;
  try {
    window.sessionStorage.setItem(KEY, "1");
  } catch {
    // Storage may be unavailable while the page remains usable.
  }
  settleMapLocationAsk();
}

/** Suggested crawls wait for the location question, and for a visit without the budget card. */
export function suggestedCrawlsMayOpen(): boolean {
  return locationAllowsInterruptivePrompt() && !budgetCardShown();
}
