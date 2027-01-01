import type { DatedMenu, PrintedMeasure } from "@/lib/datedMenuServings";

export const brownswoodMeasures: readonly PrintedMeasure[] = [
  ["other", "Pint", "Crafty Apple Medium Cider GF"],
  ["alcohol-free", "Pint", "Lucky Saint Lager AF"],
  ["other", "Pint", "Seacider"],
];

export const chequersMeasures: readonly PrintedMeasure[] = [
  ["wine", "500ml", "Ke Bonta Cortese - Baby Gavi"],
  ["wine", "175ml", "Kintu Sauvignon Blanc"],
  ["wine", "500ml", "Kintu Sauvignon Blanc"],
  ["wine", "175ml", "Bella Modella Pinot Grigio"],
  ["wine", "500ml", "Bella Modella Pinot Grigio"],
  ["beer", "Pint", "Carlsberg Pilsner"],
  ["beer", "Pint", "Estrella"],
  ["beer", "Pint", "Sapporo Premium"],
  ["beer", "Pint", "Birrificio Angelo Poretti"],
  ["other", "Pint", "Thatchers Haze"],
  ["other", "Pint", "Henry Weston"],
  ["beer", "Pint", "Guinness"],
];

const teaPots: readonly PrintedMeasure[] = [
  ["soft-drink", "Pot", "Breakfast Tea"],
  ["soft-drink", "Pot", "Earl Grey Tea"],
  ["soft-drink", "Pot", "Berry Tea"],
  ["soft-drink", "Pot", "Green Tea"],
  ["soft-drink", "Pot", "Peppermint Tea"],
  ["soft-drink", "Pot", "Chamomile Tea"],
];

export const additionalServingMenus: readonly [string, DatedMenu][] = [
  ["https://theblueboar.co.uk/menu", {
    venue: "venue-uk-w251684718", observedAt: "2026-12-31T14:05:52.645Z",
    scope: "named-servings",
    measures: [
      ["wine", "50ml", "Harveys Solera Sherry"], ["wine", "50ml", "Cockburn's Port"],
      ["wine", "50ml", "Pajzos Tokaji Aszú 2017"],
    ],
  }],
  ["https://www.newpinchellaston.co.uk/food-drink", {
    venue: "venue-uk-n651003948", observedAt: "2026-12-03T01:42:00.925Z",
    scope: "named-servings",
    measures: [
      ["wine", "175ml", "Cloud Cover Marlborough Sauvignon Blanc"],
      ["wine", "250ml", "Cloud Cover Marlborough Sauvignon Blanc"],
      ["wine", "250ml", "Fair Go Chardonnay"],
      ["wine", "250ml", "L’Evento Pinot Grigio Rosé"],
      ["wine", "250ml", "Ditchling Garden Court Rosé"],
      ["wine", "175ml", "Pico Claro Merlot"],
      ["wine", "250ml", "The Brand Malbec"],
      ["wine", "250ml", "Flor De Crastro Douro"],
    ],
  }],
  ["https://www.railwayinn-westbury.co.uk/food-drink", {
    venue: "venue-uk-w552664220", observedAt: "2026-12-03T01:42:18.566Z",
    scope: "named-servings",
    measures: [
      ["wine", "175ml", "Cloud Cover Marlborough Sauvignon Blanc"],
      ["wine", "250ml", "Cloud Cover Marlborough Sauvignon Blanc"],
      ["wine", "250ml", "Fair Go Chardonnay"],
      ["wine", "250ml", "L’Evento Pinot Grigio Rosé"],
      ["wine", "250ml", "Ditchling Garden Court Rosé"],
      ["wine", "175ml", "Pico Claro Merlot"],
      ["wine", "250ml", "The Brand Malbec"],
      ["wine", "250ml", "Flor De Crastro Douro"],
    ],
  }],
  ["https://www.themanversradcliffe.co.uk/food-drink", {
    venue: "venue-uk-w72847381", observedAt: "2026-12-03T01:40:14.081Z",
    scope: "named-servings",
    measures: [
      ["wine", "175ml", "Cloud Cover Marlborough Sauvignon Blanc"],
      ["wine", "250ml", "Cloud Cover Marlborough Sauvignon Blanc"],
      ["wine", "250ml", "Fair Go Chardonnay"],
      ["wine", "250ml", "L’Evento Pinot Grigio Rosé"],
      ["wine", "250ml", "Ditchling Garden Court Rosé"],
      ["wine", "175ml", "Pico Claro Merlot"],
      ["wine", "250ml", "The Brand Malbec"],
      ["wine", "250ml", "Flor De Crastro Douro"],
    ],
  }],
  ["https://www.thegreenmanandcourtyard.com/", {
    venue: "venue-uk-w1047443963", observedAt: "2026-12-01T00:32:21.737Z",
    scope: "named-servings",
    measures: [
      ["wine", "250ml", "Cortevista Pinot Grigio (White)"],
      ["wine", "250ml", "Cortevista Pinot Grigio (Rosé)"],
      ["wine", "125ml", "Magnifico Prosecco (Sparkling)"],
      ["wine", "125ml", "Magnifico Prosecco Rose (Sparkling)"],
    ],
  }],
  ["https://thehogget.co.uk/drinks/", {
    venue: "venue-uk-w176136344", observedAt: "2026-11-30T23:46:16.264Z",
    scope: "named-servings",
    measures: [
      ["beer", "Pint (assumed)", "PERONI"],
      ["beer", "Pint (assumed)", "BIRRA MORRETTI"],
      ["beer", "Pint (assumed)", "GUINNESS"],
      ["beer", "Pint (assumed)", "SHIPYARD PALE ALE"],
      ["soft-drink", "20OZ", "LEMONADE"],
      ["beer", "Pint (assumed)", "BUDWEISER"],
      ["beer", "Pint (assumed)", "RINGWOOD FORTYNINER ( Real Ale )"],
      ["wine", "70cl bottle", "Prosecco"],
      ["soft-drink", "20OZ", "PEPSI MAX"],
      ["soft-drink", "20OZ", "PEPSI"],
    ],
  }],
  ["https://theblacksmithsse16.com/drink", {
    venue: "venue-uk-n270420472", observedAt: "2026-10-18T21:37:58.704Z",
    scope: "named-servings",
    measures: [
      ["wine", "250ml", "Ca'Maritta Pinot Grigio Blush, Italy"],
      ["beer", "Pint", "Asahi 5.0%"],
      ["beer", "Pint", "Peroni 5.0%"],
      ["beer", "Pint", "Carling 4.0%"],
      ["beer", "Pint", "Jubel 4.0%"],
      ["beer", "Pint", "Neck Oil IPA 4.3%"],
      ["beer", "Pint", "CruzCampo 4.4%"],
      ["other", "Pint", "Cornish Orchard Golden Cider 4.5%"],
    ],
  }],
  ["https://loreoftheland.com/menu/wine-list/", {
    venue: "venue-uk-w745483505", observedAt: "2026-10-19T16:21:31.607Z",
    scope: "named-servings",
    measures: [
      ["wine", "125ml", "Framingham 2024, Marlborough, New Zealand 13% (Sauvignon Blanc)"],
      ["wine", "175ml", "Framingham 2024, Marlborough, New Zealand 13% (Sauvignon Blanc)"],
      ["wine", "175ml", "Adelaide Hills 'Aramatico' 2023, Protero, South Australia 13%"],
      ["wine", "125ml", "Adelaide Hills 'Aramatico' 2023, Protero, South Australia 13%"],
    ],
  }],
  ["https://theartichoke.net/menu-page-2/", {
    venue: "venue-190ztva", observedAt: "2026-10-19T16:21:08.701Z",
    scope: "named-servings",
    measures: [
      ["wine", "250ml", "Wally Loire Valley Sauvignon Blanc"],
      ["wine", "250ml", "Alpha Zeta Chardonnay"],
      ["wine", "250ml", "Monopolio Pinot Grigio"],
    ],
  }],
  ["https://www.thewarwickpimlico.co.uk/wine-list.html", {
    venue: "venue-uk-w447309973", observedAt: "2026-10-19T15:58:45.245Z",
    scope: "named-servings",
    measures: [
      ["wine", "250ml", "Viura, Tiempo & Lugar 2021, Spain"],
      ["wine", "175ml", "Chardonnay, Sotherton 2022, South Eastern Australia"],
      ["wine", "250ml", "Chardonnay, Sotherton 2022, South Eastern Australia"],
      ["wine", "175ml", "Sauvignon Blanc, Petirrojo, Colchagua Valley 2024, Chile"],
      ["wine", "250ml", "Sauvignon Blanc, Petirrojo, Colchagua Valley 2024, Chile"],
      ["wine", "175ml", "Pinot Grigio, Il Badalisc, Veneto 2024, Italy"],
      ["wine", "250ml", "Pinot Grigio, Il Badalisc, Veneto 2024, Italy"],
      ["wine", "175ml", "Viognier, Baron Philippe de Rothschild 2021, Pays d'Oc"],
      ["wine", "250ml", "Viognier, Baron Philippe de Rothschild 2021, Pays d'Oc"],
    ],
  }],
  ["https://www.thejollycoopers.co.uk/menus/", {
    venue: "venue-9v05po", observedAt: "2026-10-19T15:58:48.114Z",
    scope: "named-servings",
    measures: [
      ["cocktail", "175ml", "Prosecco Royale"],
      ["beer", "Pint (assumed)", "Hopback Summer Lightning"],
    ],
  }],
  ["https://www.thebluemonklondon.com/bar", {
    venue: "venue-uk-n7398105830", observedAt: "2026-10-18T22:46:37.618Z",
    scope: "named-servings",
    measures: [
      ["beer", "75cl", "Cantillon Rose de Gambrinus"],
    ],
  }],
  ["https://www.themontaguarmsbarnwell.co.uk/wp-content/uploads/2026/11/Montagu-Arms-Main-Menu.pdf", {
    venue: "venue-uk-n3093157304", observedAt: "2026-09-29",
    scope: "named-servings",
    measures: teaPots,
  }],
  ["https://www.thesuninnhardingstone.co.uk/wp-content/uploads/2026/11/Sun-Inn-Main-Menu-AW-web.pdf", {
    venue: "venue-uk-n3016494341", observedAt: "2026-12-27T02:54:11.462Z",
    scope: "named-servings",
    measures: teaPots,
  }],
  ["https://www.thepenandpencilnq.co.uk/gfx/menus_45.pdf", {
    venue: "venue-uk-n4655439069", observedAt: "2026-12-29T14:22:01.481Z",
    scope: "named-servings",
    measures: [
      ["soft-drink", "Dash", "London Essence Original Indian Tonic Water"],
      ["soft-drink", "1/2", "London Essence Original Indian Tonic Water"],
      ["soft-drink", "Dash", "London Essence Blood Orange & Elderflower Tonic"],
      ["soft-drink", "1/2", "London Essence Blood Orange & Elderflower Tonic"],
      ["soft-drink", "Dash", "London Essence Grapefruit & Rosemary Tonic"],
      ["soft-drink", "1/2", "London Essence Grapefruit & Rosemary Tonic"],
      ["soft-drink", "Dash", "London Essence White Peach & Jasmine Soda"],
      ["soft-drink", "1/2", "London Essence White Peach & Jasmine Soda"],
      ["soft-drink", "Dash", "London Essence Raspberry & Rose Soda"],
      ["soft-drink", "1/2", "London Essence Raspberry & Rose Soda"],
      ["soft-drink", "Dash", "London Essence Delicate Ginger Ale"],
      ["soft-drink", "1/2", "London Essence Delicate Ginger Ale"],
    ],
  }],
];
