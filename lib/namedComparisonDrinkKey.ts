/** Names that say what KIND of drink, never which one. Two of them are not the same pint. */
const GENERIC_DRINK_NAMES: ReadonlySet<string> = new Set([
  "a pint",
  "ale",
  "beer",
  "bitter",
  "cider",
  "draught",
  "house lager",
  "lager",
  "pint",
  "stout",
]);

export function namedComparisonDrinkKey(drink: string): string | null {
  const key = drink.toLowerCase().replace(/\s+/g, " ").trim();
  return key === "" || GENERIC_DRINK_NAMES.has(key) ? null : key;
}
