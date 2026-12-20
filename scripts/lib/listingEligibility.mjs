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

export function listingPredatesOperator(row, url, leftOn) {
  const day = typeof row.observedAt === "string" ? row.observedAt.slice(0, 10) : "";
  // Reading a London Pint Finder page today cannot date an undated quote
  // after a change of operator. Its dated menus still use the normal cutoff.
  if (leftOn && row.dateBasis === "read" && url.hostname === "londonpintfinder.com") return true;
  if (!day) return false;
  if (url.href === "https://guinndex.co.uk/pub/the-savoy-jd-wetherspoon-swindon" && day <= "2026-11-08") return true;
  return Boolean(leftOn && day <= leftOn);
}
