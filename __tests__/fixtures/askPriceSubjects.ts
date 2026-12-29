const drink = { code: "UNSUPPORTED_DRINK_PRICE_COMPARISON", wording: /other drinks across pubs/i };
const meal = { code: "UNSUPPORTED_FOOD_PRICE_COMPARISON", wording: /meal prices|dietary/i };
const item = { code: "UNSUPPORTED_PRICE_COMPARISON", wording: /not prices for that item/i };

// One of each subject for the HTTP, chat and tool boundaries. Keep the
// expected subject explicit: "wine" also matches "a glass of wine".
export const QUALIFIED_PRICE_REQUEST_SAMPLE = [
  { query: "Find me a glass of wine at the cheapest pub in Soho", ...drink },
  { query: "Somewhere cheap in Soho and glasses of wine", ...drink },
  { query: "Find me the cheapest pub in Soho with a burger near a station", ...meal },
  { query: "In Soho, burgers prices", ...meal },
  { query: "bottles of Coke in Soho costs at the cheapest pub", ...item },
  { query: "How much at the cheapest pub in Soho for wine?", ...drink },
  { query: "Prices for food at the cheapest pub in Soho", ...meal },
  { query: "Somewhere cheap for Coke in Soho", ...item },
];

export const QUALIFIED_PRICE_REQUESTS = [
  ...QUALIFIED_PRICE_REQUEST_SAMPLE,
  { query: "Somewhere cheap in Soho with food", ...meal },
  { query: "Find me the cheapest pub in Soho, with wine near the Tube", ...drink },
  { query: "Somewhere cheap for a burger near the Tube", ...meal },
  { query: "At the cheapest pub in Soho, Coke prices", ...item },
  { query: "How much is a glass of wine at the cheapest pub in Soho?", ...drink },
  { query: "burgers prices at the cheapest pub in Soho", ...meal },
  { query: "food costs at the cheapest pub in Soho", ...meal },
  { query: "What does Coke at the cheapest pub in Soho cost?", ...item },
  { query: "Cheapest for wine in Soho", ...drink },
  { query: "Somewhere cheap in Soho for food", ...meal },
  { query: "Somewhere cheap glasses of wine in Soho", ...drink },
  { query: "Somewhere cheap burgers for four in Soho", ...meal },
  { query: "Somewhere cheap pints in Soho for bottles of Coke", ...item },
  { query: "Somewhere cheap for a burger in Soho this evening?", ...meal },
];

export const JOURNEY_ENDPOINT_REQUESTS = [
  { query: "How do I get from Kings Cross to Fox and Anchor?", from: "51.53000,-0.12400", to: "51.52042,-0.10071", venueId: "venue-phg4ss", name: "Fox and Anchor" },
  { query: "Directions to Fox and Anchor from Kings Cross", from: "51.53000,-0.12400", to: "51.52042,-0.10071", venueId: "venue-phg4ss", name: "Fox and Anchor" },
  { query: "Directions to Fox and Anchor from Kings Cross right now", from: "51.53000,-0.12400", to: "51.52042,-0.10071", venueId: "venue-phg4ss", name: "Fox and Anchor" },
  { query: "How can I get from Fox & Anchor to Fox and Firkin tonight?", from: "51.52042,-0.10071", to: "51.45690,-0.01438", venueId: "venue-xoqiq5", name: "Fox and Firkin" },
  { query: "Route to Fox & Anchor from Fox and Firkin", from: "51.45690,-0.01438", to: "51.52042,-0.10071", venueId: "venue-phg4ss", name: "Fox and Anchor" },
  { query: "Any tube delays and directions to The Black Friar, Blackfriars from Kings Cross?", from: "51.53000,-0.12400", to: "51.51210,-0.10368", venueId: "venue-eltcmh", name: "The Blackfriar" },
];

const wine = { tool: "venue_drinks", category: "wine" };
const pint = { tool: "venue_prices", category: undefined };
const drinkPrice = { tool: "venue_drinks", category: undefined };

export const NAMED_QUALIFIED_PRICE_REQUESTS = [
  { query: "Wine prices at Fox and Anchor tonight?", ...wine },
  { query: "Wine prices later at Fox and Anchor?", ...wine },
  { query: "Wine this afternoon prices at Fox and Anchor?", ...wine },
  { query: "Pint prices at Fox and Anchor right now?", ...pint },
  { query: "Pint prices today at Fox and Anchor?", ...pint },
  { query: "Pint this morning prices at Fox and Anchor?", ...pint },
  { query: "Drink prices at Fox and Anchor now?", ...drinkPrice },
  { query: "Drink prices this evening at Fox and Anchor?", ...drinkPrice },
  { query: "Drink this weekend prices at Fox and Anchor?", ...drinkPrice },
];
