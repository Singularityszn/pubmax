import { normalizeSearchText } from "@/lib/textSlug";

// Keep public URLs independent of the looser matching rules below.
export function stationSlug(name: string): string {
  return name.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function stationText(text: string): string {
  return normalizeSearchText(text.replace(/['’]/g, "").replace(/&/g, " and ").replace(/[^a-zA-Z0-9]+/g, " "));
}

export function stationQuery(text: string): string {
  const query = stationText(text)
    .replace(/^(?:(?:cheap|cheapest|best) )?(?:pubs?|pints?|bars?|drinks?) (?:near|by|at|around|in) /, "")
    .replace(/ (?:tube |train |underground |railway )?station$/, "");
  return query === "me" && isNearbyPubQuery(text) ? "" : query;
}

export function isNearbyPubQuery(text: string): boolean {
  return /^(?:(?:cheap|cheapest|best) )?(?:pubs?|pints?|bars?|drinks?) near me$/.test(stationText(text));
}

export function stationLabels(name: string): string[] {
  const label = stationText(name);
  return label === "kings cross st pancras" ? [label, "kings cross", "st pancras"] : [label];
}
