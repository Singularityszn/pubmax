import type { MenuPlace } from "@/lib/ukMenuLocations";

export function menuNameWords(name: string) {
  return name.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[’']/g, "")
    .replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
}

// Use the same threshold before loading the directory and when matching its names.
export function menuSearchTerm(input: string) {
  const term = menuNameWords(input);
  return term.length < 3 || /^(cafe|coffee|club|bar|pub|hotel|restaurant|the)$/.test(term) ? "" : term;
}

export function isExactMenuName(place: { name: string }, input: string) {
  const label = menuNameWords(place.name);
  const term = menuNameWords(input);
  return term === label || term === label.replace(/^the /, "");
}

export function menuKindLabel(kind: MenuPlace["kind"]) {
  if (kind === "club") return "Club tariff";
  if (kind === "hotel_lounge") return "Hotel lounge";
  return kind === "restaurant" ? "Restaurant" : "Café";
}
