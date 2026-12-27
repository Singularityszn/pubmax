import { normalizeSearchText } from "@/lib/textSlug";

// Keep public URLs independent of the looser matching rules below.
export function stationSlug(name: string): string {
  return name.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function stationDisplayName(name: string): string {
  return / station$/i.test(name) ? name : `${name} station`;
}

function stationText(text: string): string {
  return normalizeSearchText(text.replace(/['’]/g, "").replace(/&/g, " and ").replace(/[^a-zA-Z0-9]+/g, " "));
}

export function stationQuery(text: string) {
  const normalized = stationText(text);
  const match = /^(?:(?:cheap|cheapest|best) )?(?:pubs?|pints?|bars?|drinks?) (near|by|at|around|in) (.+)$/.exec(normalized);
  const nearby = match?.[1] === "near" && match[2] === "me";
  const place = match?.[2] ?? normalized;
  const needle = nearby ? "" : place.replace(/ (?:tube |train |underground |railway )?station$/, "");
  return { needle, nearby };
}

export function stationLabels(name: string): string[] {
  const { needle: label } = stationQuery(name);
  return label === "kings cross st pancras" ? [label, "kings cross", "st pancras"] : [label];
}
