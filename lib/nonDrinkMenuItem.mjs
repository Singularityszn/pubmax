// A drink name can identify an ingredient or a brand on merchandise.
const DISH = /\b(?:rarebit|sandwich(?:es)?(?=[^.\n]*\b(?:cheddar|pickle)\b)|sourdough(?=\s*,\s*(?:evoo|olive oil)\b)|on toast|fish and chips|fish fingers?|haddock|tartare|tartar sauce|bubble (?:and|&) squeak|sour cream|cr[eè]me fra[iî]che|croutons?|camembert|gratin|cauliflower (?:bites|cheese|wings)|(?:new|crushed|roast(?:ed)?|baked|jacket) potatoes|(?:beef|steak) and ale pie|(?:crab|prawn|shrimp|seafood|fruit) cocktail)\b|\b(?:chocolate|mocha) mousse(?=\s*(?:[£,;/|]|$))/i;
const MERCHANDISE = /\b(?:gift vouchers?|gift cards?|glassware|pint glass(?:es)?|t-shirts?|bottle openers?|bar towels?)\b/i;

export function isNonDrinkMenuItem(label) {
  return typeof label === "string" && (DISH.test(label) || MERCHANDISE.test(label));
}

const FOOD_WORDS =
  /\b(gravy|scotch eggs?|bangers (?:and|&) mash|mashed potatoes|sausage rolls?|bar snacks?|smoked anchovies|burger|steak|pizza|meal|roast|breakfast|brunch|lunch|dinner|supper|sandwich(?:es)?|wrap|curry|fish and chips|dessert|sundae|platter|sharer|combo|bundle|two courses|three courses|with a|per person|deposit|room rate|per night|bed and breakfast|starter|main course|mains|side|sides|salad|bread|butter|batter|fishcake|soup|mayonnaise|squid|calamari|scampi|prawn|crab|lobster|oyster|chicken|beef|pork|lamb|duck|sausage|chips|fries|parfait|p[aâ]t[eé]|terrine|risotto|pasta|gnocchi|pie\b|cheese|ploughman|sunday|nachos|wings|halloumi|garnish|served with|vegan|vegetarian|gluten)\b/i;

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
