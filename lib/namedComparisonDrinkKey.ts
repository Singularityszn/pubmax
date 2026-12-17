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
