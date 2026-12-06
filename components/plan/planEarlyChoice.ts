/**
 * Recovery can remount the form, so the probe must block native entry whenever
 * recovery might exist. Only the clean path keeps the painted field mounted
 * long enough to adopt its words during hydration.
 */
export const PLAN_EARLY_SUGGEST_ID = "plan-early-suggest";

export const PLAN_EARLY_RECOVERY_PROBE = `(() => {
  let recovery = window.location.search !== "";
  try {
    for (const store of [window.localStorage, window.sessionStorage]) {
      for (let i = 0; i < store.length; i++) {
        if (/plan/i.test(store.key(i) || "")) recovery = true;
      }
    }
  } catch { recovery = true; }
  if (recovery) document.currentScript.previousElementSibling.removeAttribute("popovertarget");
})();`;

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
