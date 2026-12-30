import { isExactMenuName, londonMenuMatches, londonMenuPlace, menuNameWords } from "@/lib/londonMenuPlaces";
import { ukMenuLocations, type MenuPlace } from "@/lib/ukMenuLocations";

const locations = new Map(ukMenuLocations.map((place) => [place.id, place]));
const names = ukMenuLocations.map((place) => ({
  place,
  labels: [place.name, ...(place.aliases ?? [])].map((name) => {
    const full = menuNameWords(name);
    return { name, full, short: full.replace(/^the /, "") };
  }),
}));

export function placeWithMenu(id: string): MenuPlace | undefined {
  return londonMenuPlace(id) ?? locations.get(id);
}

export function menuKindLabel(kind: MenuPlace["kind"]) {
  if (kind === "club") return "Club tariff";
  if (kind === "hotel_lounge") return "Hotel lounge";
  return kind === "restaurant" ? "Restaurant" : "Café";
}

// Full branch names come before prefixes. Keep both addresses for a shared name.
export function menuMatches(input: string, includeLondon: boolean): MenuPlace[] {
  const term = menuNameWords(input);
  if (term.length < 3 || /^(cafe|coffee|club|bar|pub|hotel|restaurant|the)$/.test(term)) return [];
  const local = includeLondon ? londonMenuMatches(input) : [];
  const all: MenuPlace[] = [...local];
  for (const { place, labels } of names) {
    const label = labels.find(({ full, short }) => full === term || short === term) ??
      (term.length < 4 ? undefined : labels.find(({ full, short }) => full.startsWith(term) || short.startsWith(term)));
    // A matching trading name leads to the same branch and never creates a second result.
    if (label) all.push(label.name === place.name ? place : { ...place, name: label.name });
  }
  return all.sort((a, b) => Number(isExactMenuName(b, input)) - Number(isExactMenuName(a, input))).slice(0, 3);
}
