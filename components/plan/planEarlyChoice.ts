/**
 * On a throttled phone /plan paints seconds before its script lands. Until
 * then the entry's Suggest pubs opens this popover natively, plan.css shows
 * the painted describe-first form for it, and the field takes words. The
 * composer adopts the choice and the words in its hydration commit.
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
