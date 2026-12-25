/**
 * Keys that campaigns, ad networks and share sheets add to a link. Nothing reads them but analytics
 * (lib/posthogClient.ts), so they cannot change what the map shows. public/theme-init.js and
 * public/map-engine-boot.js receive this pattern from the document.
 */
export const MAP_LINK_TAG =
  /^(?:utm_\w+|fbclid|gclid|gclsrc|gad_source|gad_campaignid|gbraid|wbraid|dclid|msclkid|ttclid|twclid|li_fat_id|igsh|igshid|epik|rdt_cid|mc_cid|mc_eid|_gl|srsltid|ref)$/;

/** The query that decides how the map opens. A link that carries only tags opens like the plain map. */
export function mapLinkSearch(search: string): string {
  for (const key of new URLSearchParams(search).keys()) if (!MAP_LINK_TAG.test(key)) return search;
  return "";
}
