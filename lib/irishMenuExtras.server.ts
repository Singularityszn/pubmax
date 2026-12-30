import "server-only";
import sheets from "@/data/irish_menu_extras.json";
import { lookupCanonicalVenueId } from "@/lib/venueAliases";

// A total for two, a late tariff and a temporarily closed bar are never
// standalone prices for the map, basket or comparison engine.
export const extraMenus = sheets;
export type ExtraMenu = (typeof sheets)[number];

const brunchBars = [
  { id: "venue-ie-n1146292447", name: "Egans", address: "17-18, Aungier Street, Dublin, D02 XF38", lat: 53.3402594, lng: -6.2655755 },
  { id: "venue-ie-n6551427836", name: "Zozimus Bar", address: "Anne's Lane, Dublin, D02 AK30", lat: 53.3405771, lng: -6.2597707 },
];

// Only try this after a genuine miss. Never replace a pub, redirect, closure or unavailable read.
export async function brunchBarAfterMiss(id: string) {
  const alias = await lookupCanonicalVenueId(id);
  if (alias.status !== "resolved") return null;
  const bar = brunchBars.find((item) => item.id === alias.venueId);
  if (!bar || !extraMenus.some((entry) => entry.venueId === bar.id && entry.kind === "package")) return null;
  return bar;
}

const dublinMenus = new Set([
  "venue-ie-n2997549697", "venue-ie-n9238631400", "venue-ie-w80567253",
  "venue-ie-w129774681", "venue-ie-w250501876", "venue-ie-w252812519",
  ...brunchBars.map((item) => item.id),
]);

export function moreDublinBrunches(id: string) {
  return dublinMenus.has(id) ? brunchBars.filter((item) => item.id !== id) : [];
}
