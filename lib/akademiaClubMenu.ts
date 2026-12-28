// The operator spells Akademia with a K. The map has a C at the same
// building and postcode. A change to the source identity needs review.
export const akademia = {
  id: "venue-uk-n11068119080", osmId: "node/11068119080",
  name: "Cocktail Akademia", sourceName: "Cocktail Academia", sourceWebsite: null,
  address: "29a, Widmore Road, Bromley, BR1 1RW", shortAddress: "29a Widmore Road, BR1\u00a01RW",
  city: "Bromley", postcode: "BR1 1RW", lat: 51.4062232, lng: 0.0170313,
  website: "https://www.cocktailakademia.com/", publisher: "cocktailakademia.com",
  checkedAt: "2026-12-27T08:58:09.315Z", documentDate: "2025-08-18",
  menu: "https://www.cocktailakademia.com/_files/ugd/50381e_98e8579b8c644e6a9e347e77f727dfe7.pdf",
} as const;

// These are complete orders. Do not turn a mixer bundle into a single
// soft drink, or assign a measure to a bottle.
const servings = [
  ["wine", "Bottle", ["Prosecco", "Mumm Cordon Rouge Brut NV", "Mumm Rosé", "Veuve Clicquot Yellow Label Brut NV",
    "Perrier-Jouet Grand Brut", "Dom Pérignon Brut Vintage"]],
  ["vodka", "Bottle with 6 Red Bulls", ["Absolut Vodka", "Grey Goose"]],
  ["whisky", "Bottle with 6 Red Bulls", ["Jack Daniel’s"]],
  ["other", "Bottle with 6 Red Bulls", ["Hennessy VS", "Olmeca Silver Tequila"]],
  ["soft-drink", "5 Red Bulls", ["Red Bull"]],
  ["soft-drink", "6 mixers", ["Soft drink mixers"]],
  ["other", "Package total", [
    "Silver with house vodka, prosecco, 6 beers and 6 Red Bulls",
    "Gold with Mumm Brut NV, premium spirit, 6 tequila shots and 6 Red Bulls",
    "Platinum with Veuve Clicquot, 1.5L Grey Goose, 12 tequila shots and 12 Red Bulls",
  ]],
] as const;

export function akademiaServing(row: Record<string, unknown>) {
  return row.observedAt === akademia.documentDate && servings.some(([category, size, names]) =>
    row.category === category && row.servingSize === size && names.some((name) => name === row.drinkLabel),
  );
}
