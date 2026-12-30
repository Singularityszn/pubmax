import { additionalServingMenus, brownswoodMeasures, chequersMeasures } from "@/lib/additionalMenuServings";

// A named exception covers a specific serving. A complete historical menu
// needs another review before its prices can provide comparisons.
export type PrintedMeasure = readonly [category: string, serving: string, name: string];
export type DatedMenu = {
  venue: string;
  observedAt: string;
  // A mixed edition includes current comparisons alongside older menu rows.
  scope: "whole-menu" | "named-servings";
  measures: readonly PrintedMeasure[];
  pricePairs?: readonly [category: string, name: string, first: number, second: number][];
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
  ...additionalServingMenus,
  ["https://errigle.com/drinks/", {
    venue: "venue-uk-w492644797", observedAt: "2026-12-29T22:03:41.551Z",
    scope: "named-servings",
    measures: [
      ["whisky", "35ml", "Limavady Single Barrel"],
      ...pours("wine", "175ml", [
        "Familia Martínez Bujanda Joven Tempranillo", "Little Eden Shiraz", "Run by Rebels Malbec",
        "Protea Cabernet Sauvignon", "Masseria Borgo dei Trulli Primitivo", "Peth Wetz Estate Pinot Noir",
        "Cotes du Rhone Le Chevalier Gambette Carignan-Grenache-Syrah", "Umani Ronchi Villa Bianchi Verdicchio",
        "Little Eden Chardonnay", "Petal & Stem Sauvignon Blanc", "Protea Chenin Blanc",
        "Run by Rebels Viognier", "Les Nuages Sauvignon Blanc", "Peth Wetz Estate Riesling",
        "Sartori Pinot Grigio Rose", "Chateau de Berne Esprit Mediterranee Rose",
      ]),
    ],
  }],
  ["https://fivescyderhouse.co.uk/wp-content/uploads/2026/08/420x297_FivesMenu_3mm.pdf", {
    venue: "venue-uk-w309216709", observedAt: "2026-12-29T11:52:47.505Z",
    scope: "named-servings",
    measures: [
      ...pours("alcohol-free", "Pint (assumed)", ["Rattler Zero", "Guinness 0.0", "Corona Cero"]),
      ...pours("beer", "Pint (assumed)", ["Korev", "San Miguel", "Camden Pale", "Tribute"]),
      ...pours("other", "Pint (assumed)", ["Rattler Original Cyder", "Rattler Peach Cyder"]),
    ],
  }],
  ["https://imperialarmschislehurst.co.uk/wp-content/uploads/2026/03/TP251592-Imperial-Drinks-Menu-Final.pdf", {
    venue: "venue-uk-w1043791458", observedAt: "2026-12-29T11:09:09.673Z",
    scope: "named-servings",
    measures: [
      ...pours("alcohol-free", "Pint (assumed)", ["Impossibrew IPA 0.5% abv", "NuWave Lager 0.5% abv"]),
      ...pours("beer", "Pint", ["Fosters", "Neck Oil", "Madrhi", "Peroni", "Birra Moretti", "Harveys"]),
      ...pours("gin", "25ml", [
        "Bullards coastal", "Whitley Rhubarb", "Whitley Blood Orange", "Monkey 47", "Malfi", "Beefeater Pink",
      ]),
      ["other", "Pint", "Aspall"],
      ...pours("shot", "25ml", ["Tequila rose", "Baby guinness"]),
      ...pours("soft-drink", "Pint", [
        "Coca Cola", "Diet Coca Cola", "Lemonade", "Soda & Cordial", "Cordial & lemonade", "Soda",
      ]),
      ...pours("whisky", "25ml", ["Highland Park", "Dahlwinnie", "Laphroaig", "Jack Daniels"]),
      ["wine", "175ml", "Silver Reign Organic, Brut, Meopham Kent 12.5% abv"],
      ...["175ml", "250ml"].flatMap((size) => pours("wine", size, [
        "MV Marsanne Viognier, Languedoc. France 12% abv", "Artesa Organic Rioja, Spain. 13.5% abv",
        "Confidential, Lisboa, Portugal 13% abv", "Granbeau Rose, Pays d’oc. France 12.5% abv",
      ])),
      ...pours("wine", "250ml", [
        "Pinot Grigio/Catarratto, Organic. Fedele, Sicily 12.5% abv",
        "Le Charme Sauvignon Blanc, France 11.5% abv", "Sauvignon Blanc, Kuraka. New Zealand 13% abv",
        "Nero D’Avolo, Organic. Fedele, Sicily 13.5% abv", "Le Charme , Merlot, Languedoc, France 13% abv",
        "Cabernet Sauvignon, Monastier. France 13% abv",
      ]),
      ...pours("wine", "50ml", ["Taylors LBV Port 17.5%abv", "Harveys Bristol Cream Sherry 20% abv"]),
    ],
  }],
  ["https://lightbarlondon.com/wp-content/uploads/2026/11/Light-Bar-Menu-Nov-2026-2.pdf", {
    venue: "venue-uk-w205408905", observedAt: "2026-12-29T14:12:59.199Z",
    scope: "whole-menu",
    pricePairs: [
      ["wine", "Bole Bianco Spumante Brut, Romagna Doc NV", 8.5, 38],
      ["alcohol-free", "Eins Zwei Zero Sparkling Riesling (Alcohol Free)", 6.5, 35],
    ],
    measures: [
      ...pours("beer", "Pint", [
        "POSH Larger, Forest Road Brewery 4.1%", "Camden Hells lager 4.6%", "Camden Pale ale 4%", "Modello 4.5%",
        "Asahi Lager 5.2%",
      ]),
      ["other", "Pint", "Umbrella London Apple Cider 4.5%"],
      ...["125ml", "375ml", "750ml"].flatMap((size) => pours("wine", size, [
        "Valdemoreda Garnacha Rosado", "M de Minuty Côtes de Provence, France 2024",
        "2023 Rising River Chenin Blanc, Ricketey Bridge Winery", "Montalto Organic Catarratto, Malbec/Cabernet",
        "2023 Assyrtiko, Ktima Kir-Yiann", "2024 Swiftsure Sauvignon Blanc by Man ‘O War",
        "2024 Arcano, Cabernet Sauvignon/ Merlot", "2020 Mencia, Cuatro Pasos Black, Martin Codax",
        "Ventoux, Les 5 Terroirs, Samorëns Rouge",
      ])),
      ...["125ml", "750ml"].flatMap((size) => pours("wine", size, [
        "Veuve Clicquot Yellow Label Brut", "Everflyht Brut, England, NV Rosé", "Everflyht Brut, England, NV",
      ])),
      ...["375ml", "750ml"].flatMap((size) => pours("wine", size, [
        "2024 Trebbiano Fonte della Vigna", "2024 Fonte della Vigna, Rometta Sangiovese",
      ])),
      ...pours("wine", "750ml", [
        "Skerk Orange Bianco Venezia Giulia", "Veuve Clicquot Rosé",
        "2023 Chardonnay-Grenache Blend, Blanco Sobre Lias",
        "2023 Loureiro, Vinho Verde, AB Valley Wines, Amarante", "2024 Gavi di Gavi, La Meirana",
        "Feudo Arancia, Grillo", "2023 Fleurie La Madone, Les Vins Georges Duboeuf",
        "2023 Pinor Noir, Domaine de Cibadies", "2022 Norton Privada Malbec, Mendez",
        "2022 ‘Et La Banniére Crozes-Hermitage, Matthieu Barret", "2023 Chorey-Lès-Beaune, Tollot-Beaut",
        "2018 Conde Valdemar, Rioja, Reserva", "2022 Jorio Montepulciano d’Abruzzo, Umani Ronchi",
        "2022 Saperavi, Twin Vineyards, Tbilvino", "2020 Syrah, Tandem: Dom des Ouled, Alain Graillot",
      ]),
    ],
  }],
  ["https://paternostertavern.co.uk/wp-content/uploads/sites/36/2025/11/Tavern_Paternoster_BarMenu_A5_WEB-2.pdf", {
    venue: "venue-uk-w815659597", observedAt: "2026-12-29T12:08:31.197Z",
    scope: "whole-menu",
    measures: [
      ...pours("beer", "Pint", [
        "Chop Chop Session Lager", "Bengal Session IPA", "Tavern Pale Ale", "City Porter Milk Stout",
      ]),
      ["beer", "Pint (earlier menu)", "Guinness"],
      ...pours("gin", "25ml", [
        "Sipsmith", "Malfy Rosa", "Malfy Arancia", "Malfy Limone", "Hendricks", "Renais Gin", "No. 3 Berry Bros",
        "Tanqueray no.10", "Monkey 47",
      ]),
      ...pours("rum", "25ml", [
        "Havana 3", "Havana Spiced", "Havana 7", "Wray & Nephew", "Flor De Caña 12yo", "Diplomatico Reserva",
        "Brugal 1888", "Santa Teresa 1796", "Ron Zacapa 23yo",
      ]),
      ...pours("vodka", "25ml", [
        "Ketel One", "Belvedere", "Absolut Vanilla", "Ciroc", "Chase Potato Vodka", "Sauvelle",
      ]),
      ...pours("whisky", "25ml", [
        "Glenmorangie 10yr", "Dalmore 12yr", "Oban 14yr", "Fettercairn 12yr", "Laphroaig 10yr",
        "Singleton of Dufftown 12yr", "Balvenie 12yr", "Auchentoshan Three Wood", "Johnnie Walker Black label",
        "Chivas Regal", "Macallan 12yr", "Macallan 15yr", "Macallan 18yr", "Ardbeg 10yr", "Glenfiddich 12yr",
        "Monkey Shoulder", "Maker’s Mark", "Jack Daniel’s", "Hakushu Distiller’s Reserve",
        "Woodford Reserve Bourbon", "Sir Davis Rye Whisky", "Jameson",
      ]),
      ...pours("wine", "125ml", [
        "NV Laurent Perrier La Cuvée Brut, Champagne", "NV Louis Pommery Brut, Hampshire",
        "NV Prosecco Brut, Argeo Ruggeri, Venetian, Italy",
      ]),
      ...pours("wine", "175ml", [
        "2023 Gavi di Gavi 'La Minaia', Nicola Bergaglio, Piemonte, Italy",
        "2023 Sauvignon Blanc, Frost Pocket, Marlborough, NZ", "2023 Chablis, Olivier Tricon, Burgundy, France",
        "2023 Embrujo Rosado, Verum, Castilla La Mancha, Spain", "2024 Azure, Mirabeau Provence, France",
        "2021 Immortelle Roussillon, France", "2023 Pinot Noir, Hahn California, USA",
        "2024 Malbec 'Crios', Susana Balbo, Mendoza, Argentina",
        "2020 Château du Haut Plateau, St-Emilion Bordeaux, France",
      ]),
    ],
  }],
  ["https://railwayarms.co.uk/wp-content/uploads/2026/12/Railway_Arms_Drinks_Menu-Prices-Dec-2026.pdf", {
    venue: "venue-uk-n261743426", observedAt: "2026-04-02",
    scope: "named-servings",
    measures: [["beer", "Pint (April 2026 menu)", "Guinness"]],
  }],
  ["https://railwayarms.co.uk/wp-content/uploads/2022/05/Railway-Arms-Price-List-Oct-21.xlsx-Sheet1.pdf", {
    venue: "venue-uk-n261743426", observedAt: "2026-12-28T20:17:50.258Z",
    scope: "whole-menu",
    measures: [
      ...pours("other", "Pint", [
        "Gwatkin Golden Valley Scrumpy", "Simon's Wilding Perry", "Simon's The Pink One", "Luddite",
      ]),
      ...["175ml", "250ml"].flatMap((size) => pours("wine", size, ["Matumi Shiraz"])),
    ],
  }],
  ["https://thedoyenbelfast.com/wp-content/uploads/2026/01/WEB_The-Doyen-Drink-Jan-2026-1.pdf", {
    venue: "venue-uk-w155000474", observedAt: "2026-12-29T21:15:10.930Z",
    scope: "whole-menu",
    measures: [
      ...pours("alcohol-free", "Not stated", ["Rocky Rum Punch", "Nojito"]),
      ["wine", "175ml", "Antigal Estimulo Malbec"],
      ...pours("wine", "175ml", [
        "Richland Shiraz", "Legaris Roble Tempranillo", "Esk Valley Sauvignon Blanc",
        "Las Mulas Chardonnay", "Canyon Road White Zinfandel", "Errazuriz Sauvignon Blanc Blush",
      ]),
      ...pours("wine", "200ml", ["Canti Prosecco Brut", "Canti Prosecco Brut Rosé"]),
      ...pours("wine", "250ml", ["Torres Las Mulas Merlot", "Antigal Estimulo Malbec"]),
      ...pours("wine", "250ml", [
        "Richland Shiraz", "Legaris Roble Tempranillo", "Santepietre Pinot Grigio", "Esk Valley Sauvignon Blanc",
        "Las Mulas Chardonnay", "Canyon Road White Zinfandel", "Errazuriz Sauvignon Blanc Blush",
      ]),
    ],
  }],
  ["https://thepheasantkeyston.co.uk/wp-content/uploads/2026/10/Drinks-Menu_October-2026.pdf", {
    venue: "venue-uk-w232946880", observedAt: "2026-12-29T12:49:52.660Z",
    scope: "named-servings",
    measures: [
      ...pours("beer", "Pint (assumed)", [
        "Cruzcampo", "Peroni", "Asahi", "Broadway Lager", "Broadway IPA", "Levelhead IPA", "Guinness",
      ]),
      ...pours("gin", "25ml", [
        "Tanqueray", "Tanqueray Seville", "Hendricks", "Warners Rhubarb", "Bathtub Gin", "Hayman’s Old Tom",
        "Roku Japanese Gin", "Alnwick", "Newcastle Distillery Co. LDG", "Saragusta Spirits; Knot Garden",
        "Sakura Moon", "Silk Road", "Raspberry & Hibiscus",
      ]),
      ["other", "Pint (assumed)", "Thatchers Gold Cider"],
      ...pours("vodka", "25ml", ["Absolut", "Absolut Vanilla", "Reyka Icelandic vodka", "Belvedere"]),
    ],
  }],
  ["https://www.exeter.ac.uk/v8media/universityofexeter/campusservices/cafes-shops/menus/D219059_Exeter_Uni_RAM_BAR_Drinks_Menu_2026_V4.pdf", {
    venue: "venue-uk-n13233166101", observedAt: "2026-12-29T11:35:28.206Z",
    scope: "named-servings",
    measures: [
      ...pours("beer", "4 pint pitcher", [
        "Asahi Super Dry", "Jubel Beer Peach", "Camden Pale Ale", "Camden Hells Lager", "Estrella Damm",
        "Korev Lager", "Carlsberg Lager",
      ]),
      ...pours("cocktail", "2 PINT", [
        "Cherry Blush", "Citrus Fizz", "Woo Woo", "Pink Lemonade", "Spicy Mango Loco", "Rum Punch", "Pimm’s",
        "Cherry Cola",
      ]),
      ...["25ml", "50ml"].flatMap((size) => pours("other", size, [
        "Connie Glaze Elderflower Vodka Liqueur", "Connie Glaze Lemon Sherbet Vodka Liqueur",
        "Connie Glaze Pink Grapefruit Vodka Liqueur", "Sheep Dog Peanut Butter Whiskey Liqueur",
      ])),
      ...pours("other", "4 pint pitcher", [
        "Old Mout Kiwi & Lime", "Old Mout Berries & Cherries", "Old Mout Pineapple & Raspberry",
        "Sandford Devon Red Cider", "Thatchers Juicy Apple", "Thatchers Gold",
      ]),
      ...pours("soft-drink", "Dash", [
        "Coca-Cola Zero", "Diet Coke", "Schweppes Lemonade", "Soda Water", "Orange Juice", "Apple Juice",
        "Cranberry Juice", "Pineapple Juice", "Blackcurrant Cordial", "Lime Cordial",
      ]),
    ],
  }],
  ["https://www.slugandlettuce.co.uk/bars/bournemouth-the-square/menus", {
    venue: "venue-uk-n1436288414", observedAt: "2026-07-13",
    scope: "named-servings",
    measures: [
      ...pours("cocktail", "Sharing serve", ["Zero Flocks Given", "Pornstar Martini Tree"]),
      ["shot", "6 shots", "Lip Sharer (Tequila Rose)"],
      ...pours("wine", "125ml", ["Prosecco Emotivo", "Emotivo Prosecco Rosé"]),
      ...["175ml", "250ml"].flatMap((size) => pours("wine", size, [
        "Litorale Trebbiano Pinot Grigio", "Jam Shed, Chardonnay", "Turtle Bay Sauvignon Blanc",
        "Illusion Chenin Blanc", "Picpoul De Pinet Foncastel", "Vinho Verde Janelas Antigas",
        "Sea Change Merlot", "Rioja Jolaseta Crianza", "Equino Malbec", "Jam Shed, Shiraz",
        "El Dueto Pinot Noir", "Calaveras Garnacha Tempranillo Rosado", "Belle Epop Zinfandel Rosé",
        "Litorale Pinot Grigio Rosé", "Gerard Bertrand Gris Blanc Rosé", "Mirabeau, Provence Rosé",
        "Jam Shed, Rosé",
      ])),
      ...pours("wine", "250ml", ["Calaveras Verdejo Viura Blanco", "Las Calles Tempranillo"]),
    ],
  }],
  ["https://www.theclerkandwellpub.co.uk/_files/ugd/c20749_de9fc8f30dc0454b89853d200fdb41eb.pdf", {
    venue: "venue-uk-w70298958", observedAt: "2026-12-28T20:03:14.447Z",
    scope: "whole-menu",
    measures: [["beer", "Pint", "Beavertown Neck Oil"]],
  }],
  ["https://www.thefarmersunion.co.uk/_files/ugd/8edbac_a8b05712074a45998bab755349e68c66.pdf", {
    venue: "venue-uk-w223734495", observedAt: "2026-12-29T11:36:30.969Z",
    scope: "named-servings",
    measures: [
      ...pours("alcohol-free", "Pint (assumed)", ["Heineken 00", "San Miguel 0", "Erdinger 0"]),
      ...pours("soft-drink", "Dash", ["Cola", "Lemonade", "Juice", "Cordial"]),
      ["soft-drink", "Not stated", "Slushies"],
    ],
  }],
  ["https://www.thepoetbelfast.com/drink", {
    venue: "venue-uk-w736600487", observedAt: "2026-12-29T22:03:51.733Z",
    scope: "named-servings",
    measures: [
      ...pours("beer", "Pint (assumed)", ["Guinness", "Peroni", "Stella", "Harp"]),
    ],
  }],
  ["https://www.woollysheepinn.co.uk/storage/app/media/menus/Woolly%20Sheep%20Drinks%20Menu%20-%20Website.pdf", {
    venue: "venue-uk-n28345948", observedAt: "2026-12-29T11:38:52.854Z",
    scope: "whole-menu",
    measures: [
      ...pours("soft-drink", "Regular", [
        "Pepsi Max", "Pepsi", "Diet Pepsi", "Lemonade", "Orange Juice", "Apple Juice", "Cranberry Juice",
      ]),
    ],
  }],
  ["https://www.woollysheepinn.co.uk/storage/app/media/menus/Woolly%20Sheep%20Drinks%20Menu%202025%20V5%20-%20WEB.pdf", {
    venue: "venue-uk-n28345948", observedAt: "2026-12-28T17:22:13.942Z",
    scope: "whole-menu",
    measures: [
      ...pours("beer", "Pint", ["Knowle Spring", "Dark Mild", "Birrificio Angelo Poretti"]),
    ],
  }],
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
      ...chequersMeasures,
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
      ...brownswoodMeasures,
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
      ["beer", "Pint (September 2026 menu)", "Guinness"],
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
