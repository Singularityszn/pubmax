// A named exception covers a specific serving. A complete historical menu
// needs another review before its prices can provide comparisons.
export type PrintedMeasure = readonly [category: string, serving: string, name: string];
export type DatedMenu = {
  venue: string;
  observedAt: string;
  // A mixed edition includes current comparisons alongside older menu rows.
  scope: "whole-menu" | "named-servings";
  measures: readonly PrintedMeasure[];
};

function pours(category: string, size: string, names: readonly string[]): PrintedMeasure[] {
  return names.map((name) => [category, size, name]);
}

export const bridgwaterTariff = {
  venue: "venue-uk-w135114703",
  url: "https://www.lionsclubbridgwater.com/bar-tariff",
  observedAt: "2026-12-28T20:02:36.413Z",
} as const;

export const datedMenuServings: readonly [string, DatedMenu][] = [
  ["https://lazyfoxburgerbar.co.uk/en/menu/drinks-menu", {
    venue: "venue-uk-w127099420", observedAt: "2026-12-29T17:36:11.063Z",
    scope: "named-servings",
    measures: [["wine", "Flute", "Botter Prosecco Doc Spumante"]],
  }],
  ["https://chequerinn.com/drinks.html", {
    venue: "venue-uk-n1122370186", observedAt: "2026-12-29T17:48:06.669Z",
    scope: "named-servings",
    measures: [
      ["alcohol-free", "Half (unit not stated)", "Bitburger Drive Draught 0.0%"],
      ...pours("soft-drink", "Half (unit not stated)", [
        "Coca-Cola / Diet Coca-Cola", "Lemonade", "Kingsdown Sparkling Water",
      ]),
    ],
  }],
  [bridgwaterTariff.url, {
    venue: bridgwaterTariff.venue,
    observedAt: bridgwaterTariff.observedAt,
    scope: "whole-menu",
    measures: [
      ...pours("beer", "Pint", ["Guinness", "Carling", "Coors", "Madri", "Worthington's", "Cafferys", "Doom Bar"]),
      ...pours("other", "Pint", ["Thatchers Gold", "Thatchers Dry", "Thatchers Stans", "Henry Westons"]),
      ...pours("rum", "25ml", ["Bacardi", "Havana", "Rum", "Wood's Rum"]),
      ...pours("whisky", "25ml", ["Bushmills", "Jack Daniels", "Jack Daniels (Honey)", "Whisky"]),
      ...pours("gin", "25ml", ["Bombay Sapphire", "Gin"]),
      ...pours("vodka", "25ml", ["Vodka", "Vodka (House)"]),
      ...pours("wine", "50ml", ["Port", "Vermonth"]),
    ],
  }],
  // These glasses supplement the bottles and a separate 175ml Terre Forti reading.
  ["https://www.blacklion.london/drinks", {
    venue: "venue-fudfew", observedAt: "2026-12-29T03:54:37.506Z",
    scope: "named-servings",
    measures: [
      ...["175ml", "250ml"].flatMap((size) => pours("wine", size, [
        "Cap Cette Picpoul de Pinet Languedoc, France",
        "Conto Vecchio Pinot Grigio Veneto, Italy",
        "Mesa Cantina Vermentino Sardinia, Italy",
        "Peth Wetz Estate Riesling Rheinhessen, Germany",
        "Tokomaru Bay Sauvignon Blanc Marlborough, New Zealand",
        "Rebeland Swartland Chenin Blanc Swartland, South Africa",
        "Journey’s End Haystack Chardonnay Stellenbosch, South Africa",
        "Mirabeau, Cotes de Provance France 2016",
      ])),
      ["wine", "250ml", "Terre Forti Waves Trebbiano Chardonnay Emilia-Romagna, Italy"],
    ],
  }],
  ["https://bellinis-newry.tablepath.com/menus", {
    venue: "venue-uk-n960932609", observedAt: "2026-12-29T21:13:40.270Z",
    scope: "named-servings",
    measures: [
      ...pours("soft-drink", "Not stated", ["slim tonic", "elderflower tonic"]),
      ...pours("shot", "Not stated", ["kola cube", "toffee vodka"]),
      ["other", "Pint bottle", "Magners"],
      ["alcohol-free", "Pint (assumed)", "Guinness 00"],
      ...pours("soft-drink", "Jug", ["Blackcurrant", "Orange"]),
      ...pours("wine", "1/4", [
        "Chardonnay", "Pinot grigio", "Sauvignon Blanc", "prosecco", "White Zinfrandell", "Shiraz",
      ]),
    ],
  }],
  ["https://oconnorsbar.ie/food/", {
    venue: "venue-uk-n2294479025", observedAt: "2026-12-29T16:01:14.877Z",
    scope: "whole-menu",
    measures: [
      ...["750ml Bottle", "250ml Glass", "175ml Glass"].flatMap((size) => pours("wine", size, [
        "Editor Crianza: Rioja", "El Supremo: Malbec", "Las Condes Sauvignon Blanc", "Il Caggio: Pinot Grigio",
      ])),
      ["wine", "Bottle Only", "Ca’Bolani Prosecco"],
      ["wine", "200ml bottle", "Zonin Prosecco"],
    ],
  }],
  ["https://www.landmarklondon.co.uk/wp-content/uploads/2026/12/Mirror-Bar-Drinks-Menu-30.11.pdf", {
    venue: "venue-uk-n12360296201", observedAt: "2026-12-29T18:53:07.730Z",
    scope: "whole-menu",
    measures: [
      ...pours("wine", "150ml", [
        "Perrier Jouët Grand Brut Brut, NV",
        "Perrier Jouët Blason Rosé Rosé, NV",
        "Perrier Jouët Blanc de Blancs NV",
        "Lallier R.021 Brut, NV",
        "Nyetimber Brut, NV, England",
        "Nyetimber Rosé, NV, England",
      ]),
      ...pours("wine", "175ml", [
        "Malbec Catena Vista Flores",
        "Journey’s End V3 Shiraz",
        "Château De Saint Cosme",
        "Sanford & Benedict Pinot Noir",
        "Margaux Blason d’Issan",
        "Albariño Bodegas Castro Martin",
        "Sancerre Gueneau Domaine Naudet",
        "Gavi Di Gavi Terre Antiche",
        "Louis Jadot, Puligny-Montrachet",
        "Chablis J. Moreau et Fils",
        "Château Minuty Prestige Rosé",
        "Château Minuty Rosé et Or",
      ]),
      ...pours("wine", "750ml", [
        "Malbec Catena Vista Flores",
        "Journey’s End V3 Shiraz",
        "Rioja Tempranillo Cune Rioja Crianza",
        "Château De Saint Cosme",
        "Sanford & Benedict Pinot Noir",
        "Margaux Blason d’Issan",
        "Albariño Bodegas Castro Martin",
        "Sancerre Gueneau Domaine Naudet",
        "Gavi Di Gavi Terre Antiche",
        "Pinot Grigio Cantina Bolzano",
        "Louis Jadot, Puligny-Montrachet",
        "Chablis J. Moreau et Fils",
        "Château Minuty Prestige Rosé",
        "Château Minuty Rosé et Or",
        "Perrier Jouët Grand Brut Brut, NV",
        "Perrier Jouët Blason Rosé Rosé, NV",
        "Perrier Jouët Blanc de Blancs NV",
        "Lallier R.021 Brut, NV",
        "Nyetimber Brut, NV, England",
        "Nyetimber Rosé, NV, England",
        "Taittinger Réserve Brut, NV",
        "Taittinger Prestige Rosé, NV",
        "Bollinger Grande Année 2015 Vintage",
        "Dom Pérignon 2017 Vintage",
        "Dom Pérignon Rosé 2008 Vintage",
        "Krug Grande Cuvée Brut, NV",
        "Louis Roederer Cristal 2015 Vintage",
        "Nyetimber Blanc de Blancs Blanc de Blancs. NV",
        "Perrier-Jouët Belle Epoque 2016 Vintage",
        "Perrier-Jouët Belle Epoque Rosé 2014 Vintage",
        "Ruinart Blanc de Blancs Brut, NV",
      ]),
    ],
  }],
  ["https://runninghorsepub.co.uk/wp-content/uploads/2025/11/The-Runner-Drinks-Menu-Nov-2025.pdf", {
    venue: "venue-uk-w143471965", observedAt: "2026-12-29T10:42:18.481Z",
    scope: "named-servings",
    measures: [
      ["coffee", "Not stated", "Cold Latte"],
      ["coffee", "Solo", "Espresso"],
      ["gin", "25ml", "Whitley Neil"],
      ["soft-drink", "Regular", "Selection of Fruit Juice"],
      ...pours("whisky", "25ml", [
        "Jameson", "Jack Daniels", "Jack Daniels Fire", "Jack Daniels Honey", "Markers Mark",
      ]),
      ...pours("wine", "50ml", [
        "Arkell’s Special Reserve", "Harveys Bristol Cream",
      ]),
    ],
  }],
  ["https://gomshallmill.co.uk/wp-content/uploads/2021/05/drinks-list.pdf", {
    venue: "venue-uk-w523401631", observedAt: "2026-12-29T11:21:24.215Z",
    scope: "named-servings",
    measures: [
      ...pours("gin", "25ml", [
        "Mermaid", "Mermaid Pink", "Mermaid Zest", "Silent Pool Original", "Silent Pool Kaffir Lime",
        "Silent Pool Rare Citrus", "Silent Pool Rose Expression", "Tipsy Original",
        "Tipsy Strawberry & Pink Peppercorn", "Tipsy East African Mango & Cucumber", "Tipsy Signature Sloe",
        "Bombay Sapphire", "Chase Pink Grapefruit & Pomelo", "Chase Rhubarb & Bramley Apple", "Hendricks",
        "Salcombe Distillery Rose Saint Marie", "Salcombe Distillery Start Point", "Sipsmith London Dry",
        "Tanqueray London Dry", "Tanqueray No. Ten", "Whitley Neill Black Cherry", "Whitley Neill Pink Grapefruit",
        "Whitley Neill Raspberry", "Whitley Neill Rhubarb & Ginger", "Whitley Neill Blood Orange",
      ]),
      ...pours("rum", "25ml", [
        "52 North No.8 Spiced", "52 North Chocolate Caramel Liqueur", "52 North Yuzu Lime Liqueur",
        "Bacardi Carta Blanca", "Captain Morgan's Dark", "Captain Morgan's Spiced Gold", "Malibu",
        "The Kraken Black Spiced",
      ]),
      ...pours("vodka", "25ml", [
        "Absolut Blue", "Absolut Vanilla", "Grey Goose L’original", "Smirnoff Red Label",
      ]),
      ...pours("whisky", "25ml", [
        "Glenfiddich, 12 Years Old", "Glenfiddich, 15 Years Old", "Jack Daniels", "Jameson Irish",
        "Johnnie Walker's Black Label Blended Scotch", "Jura, 10 Years Old", "Laphroaig, 10 Years Old",
        "Maker's Mark", "Monkey Shoulder", "Talisker Single Malt, 10 Years Old", "Tullamore Dew",
        "XR Knob Creek Rye", "Woodford Reserve",
      ]),
      ...pours("wine", "125ml", [
        "Albury Vineyard's Surrey Hills Cuvée", "Albury Vineyard's Surrey Organic Rosé", "Bel Canto Prosecco NV",
        "Fiammetta Prosecco Rosé NV", "Luis Felipe Edwards ‘Late Harvest’ Viognier/ Sauvignon Blanc",
        "Fonseca Bin 27",
      ]),
      ["wine", "50ml", "Fernando de Castilla, Manzanilla"],
    ],
  }],
  ["https://www.kingsheadnorfolk.co.uk/media/f3fenzbl/kings-head-drinks-menu.pdf", {
    venue: "venue-uk-w131345429", observedAt: "2026-12-29T09:56:34.260Z",
    scope: "whole-menu",
    measures: [
      ...pours("wine", "125ml", [
        "Prosecco Ca’ del Console NV", "Nyetimber Classic Cuvée NV", "Nyetimber Rosé NV",
      ]),
      ...pours("wine", "175ml", [
        "Mon Roc Cinsault/Carignan Rosé 2023", "Poggio Alto Zinfandel Blush 2023",
        "Lady A Rosé, Château La Coste 2023", "House White ‘Cuvée Jacqueline’ 2023",
        "Mancura Etnia Sauvignon Blanc 2023", "'P' Pinot Grigio, Alpha Zeta 2024",
        "Chardonnay IGP, Les Caves de Rechemer 2021", "Picpoul de Pinet, Baron de Badassière 2023",
        "Featherdrop Sauvignon Blanc 2023", "House Red ‘Cuvée Jacqueline’ 2022",
        "Mancura Etnia Cabernet Sauvignon/Merlot 2023", "Syrah terre Siciliane IGT Mánnara 2022",
        "Tanguero Mendoza Malbec, Finca Filchman 2024",
        "Pionero Pinot Noir Reserva, Vina Morandé 2021", "Rioja Crianza, Gran Dominio 2021",
      ]),
      ...pours("wine", "50ml", [
        "1769 Muscat, Buitenverwachting 2021", "Château Coutet 1er Cru Classé Sauternes Barsac 2017",
      ]),
      ...pours("beer", "Pint", [
        "Woodforde’s Wherry", "Amstel", "Birra Moretti", "Cruzcampo", "Beavertown Neckoil IPA",
        "Lucky Lobster Pale Ale", "Duration Another Day Done",
      ]),
      ["other", "Pint", "Norfolk Adder Cyder"],
      ["alcohol-free", "568ml", "Guinness 0.0%"],
      ...pours("gin", "25ml", [
        "58 & Co House Gin", "St Giles Dry Gin", "Bombay Sapphire", "St Giles Pink",
        "Portobello Rd London Dry", "St Giles Mango & Passion", "Tanqueray Ten",
        "St Giles Orange & Cranberry", "Monkey 47", "Brancaster Gin", "Fishers", "Blackshuck Passion",
        "Hendricks", "Blackshuck Blush", "Hendricks Lunar", "Blackshuck Sloe", "Blackshuck",
        "What a Hoot Rasp & Pepper", "Blackshuck Whirlybird", "What a Hoot Straw & Passion",
        "Bullards Coastal", "What a Hoot Orange", "What a Hoot", "Pinkster",
      ]),
      ...pours("whisky", "25ml", [
        "Famous Grouse", "Kinahan’s KASC", "Monkey Shoulder Blended", "Dalwhinnie 15yo",
        "Four Roses Bourbon", "Isle of Jura 10yo", "Laphroaigh 10yo", "Coronation Whisky",
        "Sherry cask Single Malt",
      ]),
      ...pours("vodka", "25ml", [
        "Absolut", "Chase British Potato",
      ]),
      ...pours("rum", "25ml", [
        "Rum-Bar Silver Jamaican", "Rum-Bar Gold", "Worthy Park", "Spirited Union Coconut",
        "Spirited Union Spiced",
      ]),
    ],
  }],
  ["https://stchristopherspub.co.uk/wp-content/uploads/2026/06/StChristophersPub_DrinksMenu.pdf", {
    venue: "venue-uk-w90830735", observedAt: "2026-12-29T08:03:43.565Z",
    scope: "whole-menu",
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
    scope: "named-servings",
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
    scope: "named-servings",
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
    scope: "named-servings",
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
    scope: "whole-menu",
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
    scope: "whole-menu",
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
    scope: "whole-menu",
    measures: [
      ...pours("other", "Pint", [
        "Inch's", "Old Mout Berry",
      ]),
      ["alcohol-free", "Pint", "Heineken 0.0"],
    ],
  }],
  ["https://ytalbot.com/wp-content/uploads/2026/08/Wine-and-drinks-Aug-2026.pdf", {
    venue: "venue-uk-w979332633", observedAt: "2026-12-29T06:48:17.689Z",
    scope: "whole-menu",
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
    scope: "whole-menu",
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

// A reading date, a page anchor and a new URL spelling cannot establish a
// replacement edition. Match the document before checking its reviewed receipt.
function documentKey(url: URL) {
  const path = url.pathname.replace(/%[\da-f]{2}/gi, (escape) => {
    const character = String.fromCharCode(Number.parseInt(escape.slice(1), 16));
    return /^[\w.~-]$/.test(character) ? character : escape.toUpperCase();
  });
  return url.hostname.replace(/^www\.|\.$/g, "") + path;
}

const historicalDocuments = new Map(datedMenuServings
  .filter(([, menu]) => menu.scope === "whole-menu")
  .map(([url, menu]) => [documentKey(new URL(url)), { url, observedAt: menu.observedAt }]));

export function archivedMenuDocument(url: URL) {
  return historicalDocuments.get(documentKey(url));
}
