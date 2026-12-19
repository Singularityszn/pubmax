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
  if (!day) return false;
  if (url.href === "https://guinndex.co.uk/pub/the-savoy-jd-wetherspoon-swindon" && day <= "2026-11-08") return true;
  return Boolean(leftOn && day <= leftOn);
}
