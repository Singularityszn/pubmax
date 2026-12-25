// Whole menu labels only. A brewery, a shared prefix or a different recipe cannot stand in for a pint.
const MENU_NAMES: Record<string, string[]> = {
  "Abbot Ale": ["Greene King Abbot Ale"],
  "Amstel": ["Amstel Lager", "Amstel Draught"],
  "Asahi": ["Asahi Super Dry", "Asahi Super “Dry”", "Asahi Super Dry Draught", "Asahi Super Dry Lager", "Asahi Super Dry Draught Lager Keg"],
  "Birra Moretti": ["Moretti"],
  "Camden Hells": ["Camden Hells Lager", "Camden Hells, Lager"],
  "Carling": ["Carling Lager"],
  "Carlsberg": ["Carlsberg Pilsner", "Carlsberg Lager"],
  "Coors": ["Coors Lager"],
  "Corona": ["Corona Extra"],
  "Estrella": ["Estrella Damm"],
  "Fosters": ["Foster's", "Foster’s"],
  "Guinness": ["Guinness, Dublin", "Guinness Stout", "Guinness, Stout", "Guinness Stout Keg", "Guinness Draught", "St. James’ Gate Guinness Stout Dublin 4.2%"],
  "Kronenbourg": ["Kronenbourg 1664", "1664 Bière", "1664"],
  "Madrí": ["Madri", "Madri Lager", "Madrí Lager"],
  "Neck Oil": [
    "Beavertown Neck Oil", "Bevertown Neck Oil", "Beaver Town Neck Oil", "Beavertown - Neck Oil",
    "Neck Oil IPA", "Beavertown Neck Oil IPA", "Neck Oil (Sessions IPA)", "Beavertown Neck Oil Session IPA Tottenham 4.3%",
  ],
  "Peroni": ["Peroni Nastro Azzurro", "Peroni Nastro Azzuro", "Peroni Nastro Azzurro Lager", "Peroni Nastro Azzurro Lager Keg"],
  "Pravha": ["Pravha 4%"],
  "San Miguel": ["San Miguel Lager"],
  "Stella Artois": ["Stella", "Stella Artois Lager"],
};

const beerMenuNames = new Map(Object.entries(MENU_NAMES).flatMap(([name, labels]) =>
  [name, ...labels].map((label) => [label.toLowerCase(), name] as const)));

export function comparisonBeerName(label: string): string {
  return beerMenuNames.get(label.trim().toLowerCase().replace(/\s+/g, " ")) ?? label;
}

/** Names that say what KIND of drink, never which one. Two of them are not the same pint. */
const GENERIC_DRINK_NAMES: ReadonlySet<string> = new Set([
  "a pint",
  "ale",
  "ale & bitter",
  "beer",
  "bitter",
  "cider",
  "draught",
  "ipa",
  "lager",
  "pale ale",
  "pale ale & ipa",
  "pilsner",
  "porter",
  "red",
  "white",
  "wine",
  "pint",
  "stout",
]);

export function namedComparisonDrinkKey(drink: string): string | null {
  const key = drink.toLowerCase().replace(/\s+/g, " ").trim();
  // A serving or house label can describe the order without naming the product.
  const product = key.replace(/^(?:a )?(?:pint|half|glass|bottle) of /, "").replace(/^(?:house|guest|cask|draught) /, "");
  return !product || GENERIC_DRINK_NAMES.has(product) ? null : key;
}
