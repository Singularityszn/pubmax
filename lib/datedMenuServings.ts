// Some menus give the same serving as a current comparison. Keep each exception
// tied to its source and reading so a later edition can supply a new comparison.
export type PrintedMeasure = readonly [category: string, serving: string, name: string];
type DatedMenu = { venue: string; observedAt: string; measures: readonly PrintedMeasure[] };

function pours(category: string, size: string, names: readonly string[]): PrintedMeasure[] {
  return names.map((name) => [category, size, name]);
}

export const datedMenuServings: readonly [string, DatedMenu][] = [
  ["https://stchristopherspub.co.uk/wp-content/uploads/2026/06/StChristophersPub_DrinksMenu.pdf", {
    venue: "venue-uk-w90830735", observedAt: "2026-12-29T08:03:43.565Z",
    measures: ["125ml", "175ml", "250ml"].flatMap((size) => pours("wine", size, [
      "Panuelo Blanco, Spain",
      "Reign of Terroir Chenin Blanc Swartland, South Africa",
      "Marchesi Ervani Pinot Grigio IGT Pavia, Italy",
      "La Campagne Chardonnay, Pays d’Oc, France",
      "Picpoul de Pinet, Réserve Mirou, France",
      "Spy Valley Satellite Sauvignon Blanc NZ Marlborough, New Zealand",
      "Belvino Pinot Grigio Rosato, IGT Pavia, Italy",
      "Wicked Lady White Zinfandel, California, USA",
      "Panuelo Tinto, Spain",
      "Solstice Shiraz, Italy",
      "Casa Vista Merlot, Central Valley, Chile",
      "Rare Vineyards Pinot Noir, Vin de France, France",
      "Alma Mora Malbec, San Juan, Argentina",
    ])),
  }],
  ["https://www.the-chequers-ettington.co.uk/s/Drinks-Menu.pdf", {
    venue: "venue-uk-w218162795", observedAt: "2026-11-30T23:20:29.967Z",
    measures: [
      ...pours("gin", "25ml", [
        "Bombay Sapphire", "Cotswolds Wildflower", "Salcombe Start Point", "Monkey 47", "Gin Mare",
        "Whitley Neil Rhubarb & Ginger", "Whitley Neil Raspberry", "Sipsmith Sloe", "Malfy Lemon",
        "Malfy Blood Orange", "Mermaid Pink", "Suntory Roku", "Tanqueray", "Beefeater",
      ]),
      ...pours("whisky", "25ml", [
        "Woodford Reserve Bourbon", "Nikka From The Barrel", "Ballantines", "Cotswolds Single Malt",
        "The Naked Grouse", "Bruichladdich", "Bowmore Darkest 12yo", "Auchentoshan Three Wood", "Jack Daniels",
        "Jura 10yo", "Jameson", "Monkey Shoulder",
      ]),
      ...pours("rum", "25ml", [
        "Havana Club 7yo", "Diplomatico Reserva Exclusiva", "Havana Club Anejo Especial",
        "Appleton Estate Signature Blend", "Bumbu", "The Kraken Black Spiced", "Havana Club 3yo",
        "Bacardi Rum Carta Blanca", "Koko Kanu", "Captain Morgan Spiced",
      ]),
      ...pours("vodka", "25ml", [
        "Black Cow", "Ramsbury", "Finlandia",
      ]),
    ],
  }],
  ["https://www.thetalbotbrockley.co.uk/s/Drinks-Menu.pdf", {
    venue: "venue-uk-w211942078", observedAt: "2026-11-30T23:20:29.636Z",
    measures: [
      ...pours("whisky", "25ml", [
        "Nikka Straight from the Barrel", "Suntory Hakushu 12yr", "Eagle Rare 10yr", "EH Colonel Taylor",
        "Four Roses", "Four Roses Small Batch", "Woodford Reserve", "Woodford Reserve Double Oaked",
        "Macallan 18yr", "Oban 14yr", "Highland Park 12yr", "Bowmore 12yr", "Bunnahabhain 12yr", "Jameson",
        "Four Roses Single Barrel", "Mellow Corn", "Old Forester", "Rittenhouse Rye", "Sazerac Rye",
        "Dalmore 12yr", "Robert Burns", "Laphroaig 10yr", "Glenkinchie 12yr", "Johnnie Walker Black Label",
        "Maker’s Mark",
      ]),
      ...pours("rum", "25ml", [
        "Diplomatico Reserva Exclusiva", "Havana Club 7 year", "Cut to the Spice",
        "Plantation Pineapple Stiggins Fancy", "Ron Zacapa Centenario 23 year", "Goslings Black Seal",
        "East London Liquor Co", "Havana Club 3 year", "Koko Kanu",
      ]),
      ...pours("vodka", "25ml", [
        "Belvedere", "Chase Rhubard", "Reyka", "Zubrowka", "JJ Whitley Artisanal", "Absolut Citron",
        "Absolut Pear",
      ]),
      ...pours("gin", "25ml", [
        "Hendrick’s", "Gin Mare", "The Botanist", "Aviation", "Mattiana", "Wessex", "JJ Whitley",
        "Hayman’s Old Tom", "Hayman’s Sloe", "Bombay Sapphire Bramble", "Hayman’s London Dry",
      ]),
    ],
  }],
  ["https://thebrownswood.co.uk/drinks-menu/", {
    venue: "venue-1vse4lh", observedAt: "2026-11-30T23:20:07.972Z",
    measures: [
      ["cocktail", "Single", "Bloody Mary"],
      ["cocktail", "Double", "Bloody Mary"],
      ...pours("vodka", "25ml", [
        "Ramsbury", "Respirited", "Absolut", "Sacred",
      ]),
      ...pours("gin", "25ml", [
        "Colonel Fox", "Four Pillars Rare", "Haymans Dry", "Haymans Sloe", "Hendricks",
        "Malfy Con Arancia Blood Orange", "Malfy Con Rosa Pink Grapefruit", "Mermaid Pink Gin", "Ramsbury",
        "Haymans Exotic",
      ]),
      ...pours("whisky", "25ml", [
        "Benromach 10yo", "Evan Williams", "Lagavulin islay single malt / 16 years",
        "Laphroaig single malt / 10 years", "Bushmills", "Compass Box", "Elijah Craig", "F.E.W Bourbon",
        "Glenfiddich single malt / 12 years", "Glenmorangie single malt / 10 years", "Woven",
      ]),
    ],
  }],
  ["https://yethreelords.co.uk/wp-content/uploads/2026/01/Ye-Three-Lords-drinks-menu.pdf", {
    venue: "venue-uk-w169291627", observedAt: "2026-12-29T05:19:08.356Z",
    measures: [
      ...pours("beer", "Pint", [
        "Swizzle", "Rhapsody", "Upright", "All Ripe", "Gigglemug", "Beano", "Flying the Mags", "London Lush",
        "Beer Street", "100 Oysters", "Camden Hells", "Mahou", "Budweiser Budvar", "Stiegl Weisse",
      ]),
      ["alcohol-free", "Pint", "Budvar Nealko (Alcohol Free)"],
      ...pours("wine", "175ml", [
        "Colombard Ugni Blanc, Le Pionnier, Comte Tolosan, France", "Pinot Grigio, Portenova, Veneto, Italy",
        "Vinho Verde, Barette, Minho, Portugal", "Sauvignon Blanc, Turning Heads, Marlborough, New Zealand",
        "Carignan Grenache, Le Pionnier, Herault, France",
        "Cabernet Merlot, Fleurs de Terre, Pays d'Oc, France",
        "Rioja Tunante, Fincas de Azabache, La Rioja, Spain", "Malbec, Highest Point, Mendoza, Argentina",
        "Gamay, Les Classiques, Ardeche, France, [Chilled]", "Pinot Noir, L'Artiste, France",
        "Pinot Grigio Ramato, Il Barco, Veneto, Italy",
        "Chateau Paradis Rose, 'Essenciel' Coteaux d'AIX en Provence",
      ]),
      ...pours("wine", "125ml", [
        "Pinot Grigio, Portenova, Veneto, Italy", "Vinho Verde, Barette, Minho, Portugal",
        "Sauvignon Blanc, Turning Heads, Marlborough, New Zealand",
        "Cabernet Merlot, Fleurs de Terre, Pays d'Oc, France",
        "Rioja Tunante, Fincas de Azabache, La Rioja, Spain", "Malbec, Highest Point, Mendoza, Argentina",
        "Gamay, Les Classiques, Ardeche, France, [Chilled]", "Pinot Noir, L'Artiste, France",
        "Pinot Grigio Ramato, Il Barco, Veneto, Italy",
        "Chateau Paradis Rose, 'Essenciel' Coteaux d'AIX en Provence",
        "Prosecco Spumante Extra Dry, Portenova, Veneto, Italy",
      ]),
      ...pours("wine", "60ml", [
        "Moscatel, Mira la Mar, Jerez, Spain", "Botrytis Riesling, Alison Paulett, Clare Valley, Australia",
        "Sauternes, Chateau Le Juge ‘Les Mingets’, France",
      ]),
      ...pours("whisky", "25ml", [
        "Jack Daniels", "Glenmorangie", "Makers Mark", "Bulliet", "Woodford Reserve", "Dewars 12yr",
        "Knob Creek Bourbon", "Laphroaig", "Teeling", "Dalwhinnie 15yr", "Glenfiddich", "Highland Park 12yr",
        "Aberfeldy 12yr", "Craigellachie 13yr", "Angel’s Envy", "Oban 14yr", "Lagavulin 16yr",
        "Jura Superstition", "Cotswold Single", "Port Charlotte", "The Arran Malt", "Caol Illa 2010",
        "Caol Illa 17yr", "Octomore 5yr", "Aberlour 14yr", "Laphroaig 17yr", "Caol Illa 16yr",
      ]),
    ],
  }],
  ["https://www.topred.co.uk/wp-content/uploads/go-x/u/665bbffa-0319-4b9c-9b11-f4523eadc818/Drinks-Menu-TRL_1.pdf", {
    venue: "venue-uk-w174015901", observedAt: "2026-12-29T05:20:18.650Z",
    measures: [
      ...pours("beer", "Pint", [
        "Birra Moretti", "Cask", "Cruzcampo", "Beavertown Neck Oil", "Gamma Ray", "Amstel", "John Smith’s",
      ]),
      ...pours("wine", "175ml", [
        "Ombrellino Famoso Pinot Grigio", "Sugarbush Hill Sauvignon Blanc", "Hillville Road Chardonnay",
        "Finger Post Sauvignon Blanc", "The Old Gum Tree Shiraz", "Crescendo Merlot", "Vista Plata Malbec",
        "Pescadero Point White Zinfandel Rosé", "Ombrellino Pinot Grigio Rosé",
      ]),
      ...pours("wine", "250ml", [
        "Ombrellino Famoso Pinot Grigio", "Sugarbush Hill Sauvignon Blanc", "Hillville Road Chardonnay",
        "Finger Post Sauvignon Blanc", "The Old Gum Tree Shiraz", "Crescendo Merlot", "Vista Plata Malbec",
        "Pescadero Point White Zinfandel Rosé", "Ombrellino Pinot Grigio Rosé",
      ]),
      ...pours("other", "Pint", [
        "Inch’s", "Old Mout Cider",
      ]),
      ["vodka", "25ml", "Smirnoff"],
      ...pours("gin", "25ml", [
        "Gordon’s", "Gordon’s Pink", "Tanqueray", "Tanqueray De Seville", "Warner’s Rhubarb",
        "Warner’s Raspberry",
      ]),
      ...pours("whisky", "25ml", [
        "Bell’s", "Glenlivet", "Jameson", "Jack Daniel’s",
      ]),
      ...pours("rum", "25ml", [
        "Bacardi", "Captain Morgan Spiced Rum", "Kraken", "Malibu",
      ]),
    ],
  }],
  ["https://www.thequeenelizabethpub.co.uk/menus/drinks-menu.pdf", {
    venue: "venue-uk-w286088040", observedAt: "2026-12-29T05:20:03.883Z",
    measures: [
      ...pours("other", "Pint", [
        "Inch's", "Old Mout Berry",
      ]),
      ["alcohol-free", "Pint", "Heineken 0.0"],
    ],
  }],
  ["https://ytalbot.com/wp-content/uploads/2026/08/Wine-and-drinks-Aug-2026.pdf", {
    venue: "venue-uk-w979332633", observedAt: "2026-12-29T06:48:17.689Z",
    measures: [
      ...pours("wine", "175ml", [
        "Ladera Verde Sauvignon Blanc", "Ladera Verde Merlot", "La Cabane Reserve Marsanne Viognier",
        "Lautarul Pinot Noir", "Preciso Pinot Grigio", "Côtes du Rhône, Vieilles Vignes",
        "Eagle Creek Zinfandel Rosé", "Le Sautarel Rosé",
      ]),
      ...pours("wine", "250ml", [
        "Ladera Verde Sauvignon Blanc", "Ladera Verde Merlot", "La Cabane Reserve Marsanne Viognier",
        "Lautarul Pinot Noir", "Preciso Pinot Grigio", "Côtes du Rhône, Vieilles Vignes",
        "Eagle Creek Zinfandel Rosé", "Le Sautarel Rosé",
      ]),
      ...pours("wine", "125ml", [
        "La Cabane Reserve Marsanne Viognier", "Lautarul Pinot Noir", "Preciso Pinot Grigio",
        "Côtes du Rhône, Vieilles Vignes", "Eagle Creek Zinfandel Rosé", "Le Sautarel Rosé",
        "COTEAUX DU LAYON, SAINT-AUBIN",
      ]),
      ...pours("wine", "50ml", [
        "Tanners late Bottled Vintage Port", "Triana Pedro Ximénez, Jerez",
        "Tio Pepe Fino Palomino Sherry",
      ]),
      ...pours("other", "Not stated", [
        "cointreau", "martell cognac", "remy martin",
      ]),
      ...pours("soft-drink", "Not stated", [
        "cawston press Elderflower", "britvic Orange Juice", "j2o",
      ]),
      ...pours("rum", "Not stated", [
        "captain morgan dark", "dark skies",
      ]),
      ["other", "Pint", "Aspall"],
      ...pours("beer", "Pint", [
        "Alpacalypse", "Carling", "Guest ales", "Pravha", "Worthington", "MADRI",
      ]),
      ...pours("whisky", "Not stated", [
        "penderyn madeira finish", "tomatin 12 yr old",
      ]),
    ],
  }],
  ["https://gwestyllewgwyn.uk/wp-content/uploads/2026/07/BAR-412-Llew-Gwyn-105x297-4pp-V4-15.07.26.pdf", {
    venue: "venue-uk-w601313370", observedAt: "2026-12-29T06:48:30.907Z",
    measures: [
      ...pours("gin", "25ml", [
        "Gordons Gin", "Gordons Pink Gin", "Bombay Sapphire", "Aber Falls Marmalade Gin",
        "Aber Falls Rhubarb & Ginger Gin", "Hendricks Gin", "Whitley Neill Raspberry",
      ]),
      ...pours("wine", "50ml", [
        "Cockburns Ruby Port", "Harveys Bristol Cream",
      ]),
      ["vodka", "25ml", "Smirnoff Vodka"],
      ...pours("rum", "25ml", [
        "Captain Morgan Spiced Rum", "Bacardi", "Barti Spiced Rum", "The Kraken",
      ]),
      ...pours("whisky", "25ml", [
        "Jack Daniels", "Aber Falls Whiskey", "The Famous Grouse", "Bells", "Jamesons", "Glenfiddich",
        "Penderyn", "Whyte Mackay",
      ]),
      ["soft-drink", "Carton", "Juice"],
      ...pours("wine", "175ml", [
        "Oyster Catcher Merlot", "Finca Del Alta Malbec", "Barramundi Shiraz", "Wildwood Zinfandel Rosé",
        "Oyster Catcher Sauvignon Blanc", "Il Caggio Pinot Grigio Rosé", "Il Caggio Pinot Grigio White",
        "Barramundi Chardonnay", "Seven Degrees Marlborough Sauvignon Blanc",
      ]),
      ...pours("wine", "250ml", [
        "Oyster Catcher Merlot", "Finca Del Alta Malbec", "Barramundi Shiraz", "Wildwood Zinfandel Rosé",
        "Oyster Catcher Sauvignon Blanc", "Il Caggio Pinot Grigio Rosé", "Il Caggio Pinot Grigio White",
        "Barramundi Chardonnay", "Seven Degrees Marlborough Sauvignon Blanc",
      ]),
      ...pours("wine", "125ml", [
        "Finca Del Alta Malbec", "Barramundi Shiraz", "Wildwood Zinfandel Rosé",
        "Oyster Catcher Sauvignon Blanc", "Il Caggio Pinot Grigio Rosé", "Barramundi Chardonnay",
        "Seven Degrees Marlborough Sauvignon Blanc",
      ]),
      ["alcohol-free", "20cl", "Mini Murviedro Sparkling 0%"],
      ...pours("beer", "Pint (assumed)", [
        "Foster’s", "Cruzcampo", "Neck Oil", "John Smith’s", "Cask Ale",
      ]),
    ],
  }],
];
