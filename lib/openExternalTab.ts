/**
 * Open a link in a new tab by default. `_self` requests same-tab navigation
 * without a popup, so an OAuth return does not need a new user gesture.
 * A true result confirms the navigation request, not delivery to another app.
 *
 * `window.open(href, "_blank", "noopener")` opens the tab and then returns
 * null, by the HTML spec, every time. Four share buttons read that null as a
 * blocked popup: the tab opened, the drinker was told "Could not open
 * WhatsApp", and the share event was never sent, so `plan_invite_sent` had
 * never reached PostHog. Opening without the feature and cutting `opener` by
 * hand keeps the return value honest (null means a blocker really ate it) and
 * still leaves the new tab no handle on this page.
 */
export function openExternalTab(href: string, target: "_blank" | "_self" = "_blank"): boolean {
  if (typeof window === "undefined") return false;
  if (target === "_self") {
    window.location.assign(href);
    return true;
  }
  const tab = window.open(href, "_blank");
  if (!tab) return false;
  try {
    tab.opener = null;
  } catch {
    // A tab that refuses the write is cross-origin already and has no handle.
  }
  return true;
}
