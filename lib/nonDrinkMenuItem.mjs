// A drink name can identify an ingredient or a brand on merchandise.
const DISH = /\b(?:rarebit|sandwich(?:es)?(?=[^.\n]*\b(?:cheddar|pickle)\b)|sourdough(?=\s*,\s*(?:evoo|olive oil)\b)|on toast|fish and chips|fish fingers?|haddock|tartare|tartar sauce|bubble (?:and|&) squeak|sour cream|cr[eè]me fra[iî]che|croutons?|camembert|gratin|cauliflower (?:bites|cheese|wings)|(?:new|crushed|roast(?:ed)?|baked|jacket) potatoes|(?:beef|steak) and ale pie|(?:crab|prawn|shrimp|seafood|fruit) cocktail)\b|\b(?:chocolate|mocha) mousse(?=\s*(?:[£,;/|]|$))/i;
const MERCHANDISE = /\b(?:gift vouchers?|gift cards?|glassware|pint glass(?:es)?|t-shirts?|bottle openers?|bar towels?)\b/i;

export function isNonDrinkMenuItem(label) {
  return typeof label === "string" && (DISH.test(label) || MERCHANDISE.test(label));
}

export function isNonDrinkBundleRow(row) {
  // Page one lists this under Mocktails with orange, pineapple and cranberry juice.
  if (row.drinkLabel === "FRUIT COCKTAIL" && row.category === "alcohol-free" && row.menuOnly === true &&
      row.lane === "site-harvest" && row.venueId === "venue-osm-w72742254" &&
      row.sourceUrl === "https://nottingham.anatolianpalace.co.uk/pdf/alcoholmenu-4.pdf" &&
      row.observedAt === "2026-12-28T17:51:10.936Z" && row.priceGbp === 6.95 &&
      row.servingSize === "Not stated" && row.restaurantSection === "Mocktail") return false;
  // This branch prints Fruit Cocktail under Juices, with one price per size.
  if (row.drinkLabel === "Fruit Cocktail juice" && row.category === "soft-drink" && row.menuOnly === true &&
      row.lane === "site-harvest" && row.venueId === "venue-osm-n13307740130" &&
      row.sourceUrl === "https://juices4life.co.uk/wp-content/uploads/2026/06/juices4life_menu.pdf" &&
      row.observedAt === "2026-12-28T20:50:14.448Z" && row.restaurantSection === "Juices" &&
      ((row.servingSize === "Medium" && row.priceGbp === 4.95) ||
       (row.servingSize === "Large" && row.priceGbp === 5.95))) return false;
  // The Boozy Cow uses a name normally used for merchandise.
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
