// A drink name can identify an ingredient or a brand on merchandise.
const DISH = /\b(?:rarebit|on toast|fish and chips|(?:beef|steak) and ale pie|(?:crab|prawn|shrimp|seafood|fruit) cocktail)\b|\b(?:chocolate|mocha) mousse(?=\s*(?:[£,;/|]|$))/i;
const MERCHANDISE = /\b(?:gift vouchers?|gift cards?|glassware|pint glass(?:es)?|t-shirts?|bottle openers?|bar towels?)\b/i;

export function isNonDrinkMenuItem(label) {
  return typeof label === "string" && (DISH.test(label) || MERCHANDISE.test(label));
}
