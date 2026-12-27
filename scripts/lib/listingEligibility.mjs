import { hasRecordedHarvestPermission } from "@/lib/harvest/sourcePolicy";

export function allowedListingUrl(row, source, host, isAllowed) {
  try {
    const url = new URL(row?.sourceUrl);
    if (source?.kind === "price-listing" && !hasRecordedHarvestPermission(url.href)) return null;
    return source?.access.allowed && url.host === host && isAllowed(url.href) ? url : null;
  } catch {
    return null;
  }
}

// These pages name the previous business. Keep the original observations in
// their source packs, out of the new operator's menu and comparison results.
const formerBusinessPages = new Set([
  "https://pubwatchuk.co.uk/south-east/venue/rural-south-east--the-beech-house--n14066949802",
  "https://pubwatchuk.co.uk/london/venue/london--dean-s-bar--n311877348",
  "https://guinndex.co.uk/pub/leather-and-lace-bar-and-grill-bridgwater",
]);

export function listingPredatesOperator(row, url, leftOn) {
  if (formerBusinessPages.has(url.href)) return true;
  const day = typeof row.observedAt === "string" ? row.observedAt.slice(0, 10) : "";
  // Reading a London Pint Finder page today cannot date an undated quote
  // after a change of operator. Its dated menus still use the normal cutoff.
  if (leftOn && row.dateBasis === "read" && url.hostname === "londonpintfinder.com") return true;
  if (!day) return false;
  if (url.href === "https://guinndex.co.uk/pub/the-savoy-jd-wetherspoon-swindon" && day <= "2026-11-08") return true;
  return Boolean(leftOn && day <= leftOn);
}

/** The same public menu URL can occur on hundreds of drink rows. Never
 * share a decision across publishers, source packs or builds. */
export function listingUrlReader(source, isAllowed) {
  const host = source ? new URL(source.url).host : null;
  const urls = new Map();
  return (row) => {
    const key = row?.sourceUrl;
    if (!urls.has(key)) urls.set(key, allowedListingUrl(row, source, host, isAllowed));
    return urls.get(key);
  };
}
