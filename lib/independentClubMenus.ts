// These four operators publish bar menus online. Each check time belongs to
// the named venue. The map records supplied no website.
export const levelLiverpool = {
  id: "venue-uk-w279397331", osmId: "way/279397331", name: "Level Liverpool", sourceName: "Level",
  city: "Liverpool", address: "18-20, Fleet Street, Liverpool, L1 4AN", shortAddress: "18-20 Fleet Street, L1\u00a04AN",
  postcode: "L1 4AN", lat: 53.4032545, lng: -2.9809826, sourceWebsite: null,
  website: "https://www.levelnightclub.co.uk/", publisher: "levelnightclub.co.uk",
  menu: "https://www.levelnightclub.co.uk/bottle-menu/", checkedAt: "2026-12-27T10:44:51.224Z",
} as const;

export const kioki = {
  id: "venue-uk-n2396355960", osmId: "node/2396355960", name: "Kioki",
  city: "Swindon", address: "28, High Street, Swindon, SN1 3EP", shortAddress: "28 High Street, SN1\u00a03EP",
  postcode: "SN1 3EP", lat: 51.5514541, lng: -1.7738603, sourceWebsite: null,
  website: "https://www.kioki.co.uk/", publisher: "kioki.co.uk",
  menu: "https://www.kioki.co.uk/menu/", checkedAt: "2026-12-27T10:44:58.065Z",
} as const;

export const graceBrighton = {
  id: "venue-uk-n6408554943", osmId: "node/6408554943", name: "Grace Gentleman's Club",
  city: "Brighton", address: "51 - 52, North Street, Brighton, BN1 1RH", shortAddress: "51-52 North Street, BN1\u00a01RH",
  postcode: "BN1 1RH", lat: 50.8232549, lng: -0.142437, sourceWebsite: null,
  website: "https://graceofbrighton.com/", publisher: "graceofbrighton.com",
  menu: "https://graceofbrighton.com/menu/", checkedAt: "2026-12-27T10:41:04.676Z",
} as const;

// The operator and the Food Standards Agency (business 928439) agree on
// BH1 1PE. Keep the old map spelling only for the source identity check.
export const sonnys = {
  id: "venue-uk-w1209423102", osmId: "way/1209423102", name: "Sonny's Speakeasy",
  city: "Bournemouth", address: "224-226 Old Christchurch Road, Bournemouth, BH1 1PE",
  shortAddress: "224-226 Old Christchurch Road, BH1\u00a01PE", postcode: "BH1 1PE",
  sourceAddress: "224-226, Old Christchurch Road, Bournemouth, BH1 4PE", sourcePostcode: "BH1 4PE",
  lat: 50.722172, lng: -1.8696469, sourceWebsite: null,
  website: "https://sonnysspeakeasy.com/", publisher: "sonnysspeakeasy.com",
  menu: "https://sonnysspeakeasy.com/menus/", checkedAt: "2026-12-27T10:49:32.694Z",
} as const;

export const independentClubMenus = [levelLiverpool, kioki, graceBrighton, sonnys] as const;

// A whole bottle, a mixer bundle and an unspecified pour keep their own
// measures. The venue, source, publisher and menu flag are checked by the caller.
export function independentClubServing(row: Record<string, unknown>): boolean {
  const club = independentClubMenus.find((candidate) => candidate.id === row.venueId);
  if (!club || row.observedAt !== club.checkedAt) return false;
  const { category, servingSize: size, drinkLabel: label } = row;
  if (typeof category !== "string" || typeof size !== "string" || typeof label !== "string") return false;
  if (club === levelLiverpool) {
    const bottle = label.endsWith(" MAGNUM") ? "Magnum" : "Bottle";
    if (category === "wine") return size === bottle;
    return ["vodka", "whisky", "rum", "gin", "other"].includes(category) && size === bottle + " with two mixer carafes";
  }
  if (club === kioki) {
    const mocktail = label === "Virgin Colada" || label === "Tropical Shimmer";
    return size === "Not stated" && category === (mocktail ? "alcohol-free" : "cocktail");
  }
  if (club === sonnys) {
    if (category === "cocktail") return size === "Not stated";
    if (category === "whisky") return size === (label.startsWith("The Macallan ") ? "25ml" : "Not stated");
    return category === "wine" && ["125ml", "250ml", "20cl", "Bottle", "Magnum"].includes(size);
  }
  if (category === "wine") return ["Not stated", "125ml", "250ml", "Bottle"].includes(size);
  if (category === "shot") return size === (label === "Jäger Bomb x 3" ? "3 shots" : "Shot");
  if (["beer", "cocktail", "soft-drink"].includes(category) || label === "Magners (Cider)") return size === "Not stated";
  return ["vodka", "whisky", "rum", "gin", "other"].includes(category) &&
    ["Single with mixer", "Double with mixer", "Bottle with two mixers"].includes(size);
}
