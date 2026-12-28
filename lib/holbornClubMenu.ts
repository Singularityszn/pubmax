// The operator gives the address. OSM has only the name, nightclub tag and
// location. A later map change to any of these blank fields needs a recheck.
export const holborn = {
  id: "venue-uk-n9712566017", osmId: "node/9712566017", name: "Lucky Voice Holborn", sourceName: "Lucky Voice",
  sourceAddress: null, sourcePostcode: null, sourceWebsite: null,
  address: "84, Chancery Lane, London, WC2A 1DL", shortAddress: "84 Chancery Lane, WC2A\u00a01DL",
  city: "London", postcode: "WC2A 1DL", lat: 51.5158295, lng: -0.1120084,
  website: "https://www.luckyvoice.com/bars/holborn", publisher: "luckyvoice.com",
  checkedAt: "2026-12-27T06:56:35.524Z", documentDate: "2026-05-14",
  menu: "https://www.luckyvoice.com/documents/6a0acdc819f14aa256a053a4",
} as const;

const lowAlcoholServings = new Map<string, readonly string[]>([
  ["Mocktail", ["Abracadabra", "Aloha", "Walking On Sunshine", "Wannabe"]],
  ["Non-alcoholic cocktail", ["Soda Pop", "Dancing Through Life", "Aper-No Spritz", "Se-Ño-Rita"]],
  ["25ml", [
    "Crossip Blazing Pineapple", "Crossip Pure Hibiscus", "Crossip Fresh Citrus",
    "Gordon’s Pink 0.0%", "Tanqueray 0.0%",
  ]],
]);
const lowBeers = ["Lucky Saint Lager 0.5%", "Lucky Saint IPA 0.5%", "Corona 0%"];

function holbornLowAlcohol(label: string, size: string) {
  if (label === "Sparkling Wine Sea Change (non-alc)") return size === "Bottle" || size === "125ml";
  if (label === "Kopparberg Fruity Cider 0.0% (500ml)") return size === "500ml" || size === "Bucket (8)";
  if (lowBeers.includes(label)) return size === "330ml" || size === "Bucket (8)";
  return lowAlcoholServings.get(size)?.includes(label) === true;
}

const sections: ReadonlyMap<unknown, readonly string[]> = new Map([
  ["beer", ["330ml", "Bucket (8)", "Not stated"]],
  ["wine", ["Bottle", "125ml", "250ml"]],
  ["cocktail", ["Cocktail", "Sharer"]],
  ["shot", ["6 shots", "25ml", "50ml"]],
  ["soft-drink", ["Not stated", "Mixer"]],
  ["other", ["Bottle", "25ml", "500ml", "Not stated", "Bucket (8)", "6 shots"]],
  ...["rum", "gin", "vodka", "whisky"].map((key): [string, string[]] => [key, ["25ml", "Bottle"]]),
]);

export function holbornServing(row: Record<string, unknown>) {
  const { servingSize, category, drinkLabel } = row;
  if (row.observedAt !== holborn.documentDate || typeof servingSize !== "string" || typeof drinkLabel !== "string") return false;
  if (category === "alcohol-free") return holbornLowAlcohol(drinkLabel, servingSize);
  return sections.get(category)?.includes(servingSize) === true;
}
