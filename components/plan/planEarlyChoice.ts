import { DEVICE_ACCOUNT_OWNER_KEY, deviceAccountOwner } from "@/lib/deviceAccountIdentity";
import { safeLocalStorage } from "@/lib/safeStorage";

/**
 * Recovery can remount the form, so the probe must block native entry whenever
 * recovery might exist. Only the clean path keeps the painted field mounted
 * long enough to adopt its words during hydration.
 */
export const PLAN_EARLY_SUGGEST_ID = "plan-early-suggest";

const recoveryProbe = (block: string) => `(() => {
  let recovery = window.location.search !== "";
  try {
    for (const store of [window.localStorage, window.sessionStorage]) {
      for (let i = 0; i < store.length; i++) {
        if (/plan/i.test(store.key(i) || "")) recovery = true;
      }
    }
  } catch { recovery = true; }
  if (recovery) ${block};
})();`;

export const PLAN_EARLY_RECOVERY_PROBE = recoveryProbe('document.currentScript.previousElementSibling.removeAttribute("popovertarget")');
/** Shows the opening line over the painted form (PlanPaintedHold) while there may be a plan to recover. */
export const PLAN_PAINTED_HOLD_PROBE = recoveryProbe("document.currentScript.previousElementSibling.hidden = false");

export const PLAN_EARLY_BUSY_ID = "plan-early-busy";
const EARLY_SUBMIT = "data-plan-early";

/**
 * Holds one tap on Plan it, or Enter in its field, until the planner code arrives.
 * The mark carries the device's account, so a plan is never sent for the next person.
 * Editing the words, using another control or leaving the page takes the tap back.
 * It changes attributes only: changed text would make React paint the form again.
 */
export const PLAN_EARLY_SUBMIT_SCRIPT = `(() => {
  const painted = () => document.querySelector('.planDescribeFirst [data-primary-action] button[aria-disabled="true"]');
  const mark = (on) => {
    const button = painted();
    if (!button) return;
    if (on) {
      let owner = "";
      try { owner = window.localStorage.getItem("${DEVICE_ACCOUNT_OWNER_KEY}") || ""; } catch {}
      button.setAttribute("${EARLY_SUBMIT}", owner);
      button.setAttribute("aria-busy", "true");
    } else {
      button.removeAttribute("${EARLY_SUBMIT}");
      button.removeAttribute("aria-busy");
    }
    const note = document.getElementById("${PLAN_EARLY_BUSY_ID}");
    if (note) note.hidden = !on;
  };
  const isField = (target) => target instanceof Element && target.id === "plan-describe-first-query";
  document.addEventListener("click", (event) => {
    const control = event.target instanceof Element && event.target.closest("a, button, summary");
    if (control) mark(control === painted());
  }, true);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing && isField(event.target)) mark(true);
  }, true);
  document.addEventListener("input", (event) => { if (isField(event.target)) mark(false); }, true);
  window.addEventListener("pagehide", () => mark(false));
})();`;

/** Reads the held tap once. A tap from another account is dropped. */
export function takePlanEarlySubmit(doc: Document): boolean {
  const button = doc.querySelector(`[${EARLY_SUBMIT}]`);
  if (!button) return false;
  const owner = button.getAttribute(EARLY_SUBMIT);
  button.removeAttribute(EARLY_SUBMIT);
  button.removeAttribute("aria-busy");
  return owner === (deviceAccountOwner(safeLocalStorage()) ?? "");
}

/** The crawl name typed into the painted form, and whether suggestions were opened over it. */
export function readPlanEarlyTitle(doc: Document): { title: string; suggesting: boolean } | null {
  const title = doc.querySelector<HTMLInputElement>("#plan-title")?.value.slice(0, 80);
  if (!title) return null;
  const flag = doc.getElementById(PLAN_EARLY_SUGGEST_ID);
  return { title, suggesting: Boolean(flag && popoverOpen(flag)) };
}

function popoverOpen(element: Element): boolean {
  try {
    return element.matches(":popover-open");
  } catch {
    return false;
  }
}

/** Reads the painted choice once and closes it. */
export function takePlanEarlyChoice(doc: Document): boolean {
  const flag = doc.getElementById(PLAN_EARLY_SUGGEST_ID);
  if (!flag || !popoverOpen(flag)) return false;
  flag.hidePopover?.();
  return true;
}
