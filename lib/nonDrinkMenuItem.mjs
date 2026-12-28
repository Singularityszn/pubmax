// A drink name can identify an ingredient or a brand on merchandise.
const DISH = /\b(?:rarebit|sandwich(?:es)?(?=[^.\n]*\b(?:cheddar|pickle)\b)|sourdough(?=\s*,\s*(?:evoo|olive oil)\b)|on toast|fish and chips|fish fingers?|haddock|tartare|tartar sauce|bubble (?:and|&) squeak|sour cream|cr[eè]me fra[iî]che|croutons?|camembert|gratin|cauliflower (?:bites|cheese|wings)|(?:new|crushed|roast(?:ed)?|baked|jacket) potatoes|(?:beef|steak) and ale pie|(?:crab|prawn|shrimp|seafood|fruit) cocktail)\b|\b(?:chocolate|mocha) mousse(?=\s*(?:[£,;/|]|$))/i;
const MERCHANDISE = /\b(?:gift vouchers?|gift cards?|glassware|pint glass(?:es)?|t-shirts?|bottle openers?|bar towels?)\b/i;

export function isNonDrinkMenuItem(label) {
  return typeof label === "string" && (DISH.test(label) || MERCHANDISE.test(label));
}

/** The Boozy Cow prints this coconut cocktail under a name normally used for merchandise. */
export function isNonDrinkBundleRow(row) {
  if (row.drinkLabel === "THE WET T-SHIRT" && row.category === "cocktail" && row.menuOnly &&
      row.lane === "site-harvest" && row.venueId === "venue-uk-n2127679448" &&
      row.sourceUrl === "https://www.boozycow.com/downloads/BOOZY_DRINKS_web_Sep26.pdf") return false;
  return isNonDrinkMenuItem(row.drinkLabel);
}

const FOOD_WORDS =
  /\b(burger|steak|pizza|meal|roast|breakfast|brunch|lunch|dinner|supper|sandwich(?:es)?|wrap|curry|fish and chips|dessert|sundae|platter|sharer|combo|bundle|two courses|three courses|with a|per person|deposit|room rate|per night|bed and breakfast|starter|main course|mains|side|sides|salad|slaw|bread|butter|batter|fishcake|soup|broth|mayonnaise|squid|calamari|scampi|prawns?|crab|lobster|oysters?|mussels?|scallops?|seafood|chicken|beef|pork|lamb|duck|sausages?|chips|fries|wedges|parfait|p[aâ]t[eé]|terrine|risotto|pasta|linguine|tagliatelle|spaghetti|penne|lasagne|gnocchi|focaccia|ciabatta|bruschetta|pie\b|cheese|ploughman|sunday|nachos|wings|halloumi|garnish|served with|haggis|neeps|tatties|mash|vegan|vegetarian|gluten)\b/i;

export function hasFoodWords(text) {
  const withoutDrinkQualifiers = text
    .replace(/\bgluten[- ]free\b/gi, "")
    .replace(/\bbreakfast(?=\s+tea\b)/gi, "")
    .replace(/\bvegan(?=\s+(?:beer|lager|ale|stout|cider|wine|cocktail)\b)/gi, "");
  return FOOD_WORDS.test(withoutDrinkQualifiers) || isNonDrinkMenuItem(text);
}

export function isCocktailRecipe(label) {
  return typeof label === "string" && /^(?:BELFAST COFFEE Bán Poitín, Cold Brew Coffee, Cream, Demerara, Nutmeg|Morgan Spiced, Sugar Syrup, Strawberry purée, Fresh Lime blended with Ice)$/i.test(label);
}
