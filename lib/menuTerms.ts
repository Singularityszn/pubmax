import { decemberMenuNotes } from "@/lib/decemberMenuNotes";
import { bridgwaterTariff, datedMenuServings, type DatedMenu, type PrintedMeasure } from "@/lib/datedMenuServings";

/** Keep the printed amount and show any terms that affect a visit. */
const littleMill = "venue-uk-w670306544";
const boteco = "venue-uk-n1591177495";
const crucible = "venue-uk-n6286763837";
const karaoke = "venue-uk-n2689449566";
const rivoli = "venue-uk-n3357929212";
const angelHouse = "venue-uk-w217467900";
const enstone = "venue-uk-n15417682";
const woodstock = "venue-uk-n5349615442";
const ewhurst = "venue-uk-w525169089";
const whiteHart = "venue-uk-w177671707";
const whiteHorse = "venue-uk-w116932213";
const woodstockDrinks = "https://thecrownwoodstock.com/menus/drinks.pdf";
const johnnys = "venue-uk-w971213611";
const noels = "venue-bhm-1cnswoa";
const northLane = "venue-lds-pvpq9q";
const napoleons = "venue-lds-fmcfis";
const cavells = "venue-uk-w103835230";
const leedsBar = "https://napoleons-casinos.co.uk/the-casinos/leeds/food-and-drink/drinks-menu/";
const ciderAndShandy = new Set(["ASPALL CYDER", "CARLING BLACK FRUITS", "CARLING SHANDY", "WORTHINGTONS SHANDY"]);

// These measures belong to a single menu. Other pubs can publish the same drink in a different size.
export const sirHenrysMenu = "https://www.sirhenrys.co.uk/_files/ugd/3d23b7_6017f6d2f9b64b678da6439878c95abb.pdf";
export const princeWilliamMenu = "https://www.theprincewilliam.co.uk/wp-content/uploads/2026/02/DRINKS-MENU-2026.pdf";
export const crownMarnhullMenu = "https://www.crownmarnhull.com/_files/ugd/48fdc7_ca86a281c95a420e978fde956f935449.pdf";
export const norLoftMenu = "https://www.marketstreethotel.co.uk/media/nor-loft-champagne-and-drinks-menu.pdf";
const blueBoarMenu = "https://blueboarlondon.com/app/uploads/2026/11/1BBP-Drinks-Menu-KCAL-Folder-23.11.26-D.pdf";

type ServingMenu = DatedMenu | { venue: string; observedAt?: never; scope?: never; measures: readonly PrintedMeasure[] };

const bellAndCrownZeals = "venue-uk-n4898407400";

const servingMenus = new Map<string, ServingMenu>([
  ...datedMenuServings,
  ["https://cdn-bellandcrown.b-cdn.net/wp-content/uploads/2026/07/BC-Drinks.pdf", {
    venue: bellAndCrownZeals,
    measures: [
      ["beer", "Pint", "Mahou 4.8%"],
      ["other", "Pint", "Thatchers Gold 4.5%"],
      ["other", "Pint", "Kicking Goat Cider 4.8%"],
    ],
  }],
  ["https://www.alfieswinchester.com/wp-content/uploads/sites/145/2026/01/2026-WINTER-WINE-MENU-1.pdf", {
    venue: "venue-uk-w310741308",
    measures: [
      "VALDEMOREDA VIURA",
      "VIALETTO PINOT GRIGIO DOC",
      "THORNHILL CHARDONNAY",
      "ESPRIT MARIN PICPOUL DE PINET",
      "FEATHERDROP BAY SAUVIGNON BLANC",
      "MORANDE COLECCION PRIVADA MERLOT",
      "JEALOUSY PINOT NOIR",
      "BODEGA NORTON FINCA LA COLONIA COLECCION MALBEC",
      "TEMPIO PROSECCO DOC",
      "SESSOLA PINOT GRIGIO ROSATO",
      "NYETIMBER CLASSIC CUVEE",
      "CUVEE FLORETTE COTES DE PROVENCE",
      "M DE MINUTY COTES DE PROVENCE",
      "VEUVE CLICQUOT BRUT YELLOW LABEL CHAMPAGNE",
    ].map((name): PrintedMeasure => ["wine", "750ml", name]),
  }],
  [sirHenrysMenu, {
    venue: "venue-uk-w617645074",
    measures: [
      ["wine", "50ml", "Muscat - France"],
      ["wine", "50ml", "Harveys Bristol Cream Sherry - Spain"],
      ["wine", "50ml", "Taylors LBV Port - Portugal"],
      ["soft-drink", "150ml", "Schweppes Tonic"],
      ["soft-drink", "150ml", "Slimline Tonic"],
      ["soft-drink", "375ml", "Ginger Beer"],
    ],
  }],
  [princeWilliamMenu, {
    venue: "venue-uk-n7046989586",
    measures: [["alcohol-free", "Pint", "Guinness 0% Micro-draught"]],
  }],
  ["https://theshooglypeg.co.uk/wp-content/uploads/2025/09/Drinks_menu_shoogly_june_25.pdf", {
    venue: "venue-uk-n41483839",
    measures: [["wine", "200ml", "Prosecco"], ["wine", "750ml", "Prosecco"]],
  }],
  [crownMarnhullMenu, {
    venue: "venue-uk-w123982212",
    measures: [
      ["alcohol-free", "Pint", "Clear Horizon 0.0%"],
      ["wine", "200ml", "Prosecco, Lunetta Spumante - Veneto, Italy"],
    ],
  }],
  [norLoftMenu, {
    venue: "venue-uk-n12699215396",
    measures: [["wine", "50ml", "Port of Leith Tawny Port, Portugal"]],
  }],
  [blueBoarMenu, {
    venue: "venue-1hkvco4",
    measures: [["alcohol-free", "Pint", "HEINEKEN 0.0%"]],
  }],
]);

function hasPrintedMeasure(menu: ServingMenu | undefined, category: unknown, size: unknown, label: unknown): boolean {
  return menu?.measures.some(([type, serving, name]) => type === category && serving === size && name === label) ?? false;
}

// A whole edition can be restricted without every label being approved for display.
export function hasReviewedServing({ venueId, sourceUrl, observedAt, category, servingSize, drinkLabel }: Record<string, unknown>): boolean {
  const menu = typeof sourceUrl === "string" ? servingMenus.get(sourceUrl) : undefined;
  return !!menu && menu.venue === venueId && menu.observedAt === observedAt && hasPrintedMeasure(menu, category, servingSize, drinkLabel);
}

const kingsHeadWinchmore = "venue-1iz0h7y";
const kingsHeadDrinks = "https://www.thekingsheadn21.co.uk/food-drink/";

// Keep the pub’s wine codes exactly as printed. The menu gives no volumes for them.
function isWinchmoreWineCode(category: unknown, size: unknown): boolean {
  if (category === "alcohol-free") return size === "S" || size === "B";
  return category === "wine" && (size === "S" || size === "M" || size === "L" || size === "B" || size === "MG" || size === "Mg");
}

const asshetonArms = "venue-uk-w325726412";
const asshetonWines = new Set([
  "IL CORTIGIANO PROSECCO", "LUNETTA PROSECCO ROSÉ EXTRA DRY, ITALY", "LAURENT-PERRIER LA CUVÉE CHAMPAGNE, FRANCE",
]);
const waitingRoom = "venue-uk-w884349986";
const sparklingWines = new Set([
  "PROSECCO BRUT, RUGGERI, ITALY", "PROSECCO BRUT ROSE, RUGGERI, ITALY", "SASSOMORO, RED SPARKLING,ITALY",
]);

type SampleList = {
  url: string;
  note: string;
  wine?: string[];
  coffee?: string[];
  columns?: "espresso" | "draught";
};

const wineGlasses = ["125ml", "175ml", "250ml"];
const pilot = "venue-uk-w1080938531";
const notsa = "venue-uk-n4693974643";
const craswall = "venue-uk-w211193269";
const georgeStreet = "venue-uk-n2100296385";
const georgeStreetMenu = "https://www.slugandlettuce.co.uk/bars/edinburgh-george-street/menus";
const backLane = "venue-uk-n34043297";
const deluca = "venue-uk-w1161803015";
const willian = "venue-uk-w136180209";
const vineyard = "venue-uk-n1907450735";
const manchester = "venue-uk-n1510001460";
const wrestlers = "venue-flflsf";
const brooklyn = "venue-uk-n5002591274";
const lindisfarne = "venue-uk-w239371830";
const meatAndBarrel = "venue-uk-n1982094449";
const paddleMenu = "https://www.meatandbarrel.net/uploads/b/90c013d0-b6f7-11ea-9246-29edf3205ab4/M&B%20SMALL%20Menu%20NOV%2020%20v3.pdf";
const nibley = "venue-uk-w100988434";
const duckAndTipple = "venue-uk-n12161126168";
const duckDrinks = "https://www.duckandtipple.co.uk/drink";
const bristolKaraoke = "venue-uk-w186310152";
const copperCats = "venue-uk-n4437784594";
const rBar = "venue-uk-w137389399";
const maltLounge = "venue-uk-n12239831101";
const barts = "venue-uk-n9594135917";
const radioRooftop = "venue-uk-n2916237763";
const tiltedWig = "venue-uk-w244088488";
const sideHustle = "bar-side-hustle";
const sideHustleDinner = "https://assets.hiltonstatic.com/images/v1718959221/dx/wp/lonnmnd-nomad-london/media-library/Side-Hustle-Dining-Menu/Side-Hustle-Dining-Menu.pdf";
const seasonalMargaritas = new Set([
  "Seasonal Margarita (Mango, Guava & Almond)",
  "Seasonal Margarita (Tamarind, Holy Trinity Chillies, Ipa)",
]);
const shoebury = "venue-uk-w1534692609";
const sampleLists = new Map<string, SampleList>([
  [shoebury, {
    url: "https://angelinnpub.co.uk/wp-content/uploads/2026/12/Venue-Menu-Single-Page-Dec-2026-WEB.pdf",
    note: "The Angel Inn at Parsons Corner lists festive drinks on its December 2026 menu. The £8 liqueur coffee also appears under hot drinks. Vintages can change. Check unmarked wine sizes and current availability.",
  }],
  [tiltedWig, {
    url: "https://www.tiltedwigwarwick.co.uk/_files/ugd/6d9fab_f3788e3679ba4ec4894fdc09bd2be505.pdf",
    note: "The Tilted Wig listed these drinks on its April 2024 breakfast menu. Check today’s prices and breakfast times.",
  }],
  ["venue-uk-n4528462826", {
    url: "https://petitcafe.uk/wp-content/uploads/2026/11/PetitCafeDrinksAW2026-27.pdf",
    note: "Petit Cafe du Coin listed its pistachio latte as a winter special in November 2026. Walk-ins only at 60 Berry Street.",
  }],
  ["venue-uk-n257167103", {
    url: "https://www.foxandgoat.co.uk/wp-content/uploads/2025/05/Copy-of-Menu-may-25.pdf",
    note: "The Fox & Goat’s May 2025 menu lists Lemon & Ginger and Peach & Orange at £3 per pot for breakfast, Monday to Saturday, 9am to 11am.",
  }],
  ["venue-uk-n7728004959", {
    url: "https://thequeensarms.com/dine/menus",
    note: "The Queens Arms at Corton Denham lists these hot drinks and juices on a sample breakfast menu. Prices and choices can change.",
    coffee: ["Mozzo flat white", "Mozzo americano", "Mozzo cappuccino"],
  }],
  ["venue-55zk1k", {
    url: "https://table11.co.uk/table11-shisha-lounge-menu/",
    note: "Table 11 requires a minimum spend of £10 per person. The teapot prices cover the whole pot. The menu gives no cup or glass volumes.",
  }],
  [bristolKaraoke, {
    url: "https://www.centralkaraoke.uk/food-drink",
    note: "Central serves these drinks in private karaoke rooms. Each £36 cocktail is a 1L special. Check availability. Rooms start at £8 per person, paid separately. The online fee is £1.50. Minimum two guests, or four on Fridays, Saturdays and special days. Under-18s need an adult and must leave by 9pm.",
    wine: ["175ml", "700ml"],
    coffee: ["HK style coffee"],
  }],
  [copperCats, {
    url: "https://coppercats.uk/copper-cats-bar-menu.pdf",
    note: "Copper Cats lists autumn and winter prices for its ground-floor pub. Check walk-in access and minimum spend with the venue. Brands can vary.",
    wine: ["175ml", "250ml", "75cl bottle", "20cl bottle"],
  }],
  ["venue-uk-n9502835617", {
    url: "https://www.theblueposts.co.uk/wp-content/uploads/2026/09/from-Wed-TM-WINE-LIST-05.26pdf.pdf",
    note: "The Mulwray’s September 2026 wine list is a sample. Vintages can change. The 12.5% service charge is optional. The 2021 to 2024 menus give some prices without sizes.",
    wine: ["375ml"],
  }],
  ["venue-uk-n1366611040", {
    url: "https://www.mumuexperience.com/mumu/wp-content/uploads/2020/01/Mu-Mus-Booth-Menu-PDF.pdf",
    note: "Mu Mu’s January 2020 booth prices may have changed. Over 18s only. Book for four or more from 10pm on Fridays and Saturdays. Check entry fees separately.",
    wine: ["200ml", "1750ml"],
  }],
  ["venue-uk-n2766493528", {
    url: "https://www.ishvenues.uk/wp-content/uploads/2025/07/TTS-Menu-2025.pdf",
    note: "The Thirsty Scholar requires a free membership card for entry. Anyone can apply. These prices come from its April 2025 menu.",
    coffee: [
      "Latte (regular)", "Latte (large)", "Cappuccino (regular)", "Cappuccino (large)",
      "Americano (regular)", "Americano (large)", "Mocha (regular)", "Mocha (large)",
      "Flat White (regular)", "Cortado (regular)", "Cortado (large)", "Single Espresso (regular)",
      "Double Espresso (regular)", "Single Espresso Macchiato (regular)", "Double Espresso Mocchiato (regular)",
    ],
  }],
  [rBar, {
    url: "https://revenge.co.uk/r-bar-drinks-menu/",
    note: "R-Bar offers 40% off marked drinks until 8pm. Prices shown exclude the discount. Check mixers and draught sizes. The menu gives two prices for Take Pineapple Tequila with mixer and Three Spirit Livener. Ask which size each covers.",
    wine: wineGlasses,
  }],
  [maltLounge, {
    url: "https://www.themaltlounge.co.uk/wp-content/uploads/2021/05/The-Malt-Drinks-Tea-Coffee-2021.pdf",
    note: "The Malt Lounge’s May 2021 hot drinks and August 2023 spirits may have changed. The vermouth, bitters and amaro list shows 100ml and 50ml together. Ask which size each price covers. Whisky bottle prices cover the whole bottle. The 12.5% service charge is optional.",
    coffee: ["Espresso (coffee)"],
  }],
  [barts, {
    url: "https://www.barts-london.com/propeller/uploads/sites/8/2024/10/25_03-Barts-drinks-menu-DIG.pdf",
    note: "Barts listed the 33cl beers and Veuve Clicquot Vintage Blanc in March 2025. Check current prices. The service charge is optional.",
  }],
  ["venue-uk-w363362856", {
    url: "https://boderw.co.uk/wp-content/uploads/2026/09/Brunch-Menu-1.png",
    note: "Bod Erw lists these drinks on a sample brunch menu. The selection can change daily. Check when brunch is served.",
  }],
  ["venue-uk-n11655989746", {
    url: "https://www.kingsinncastlewellan.com/attachment/_be0c61e41b23a3c6_en_sample_wine_list_.pdf",
    note: "King’s Inn gives one price per wine on its sample list. Ask which glass or bottle size each price covers.",
  }],
  ["venue-uk-n6703678326", {
    url: "https://www.maudstationhotel.co.uk/files/Food%20menu%20July%2026.png",
    note: "The Station Hotel’s July 2026 sample menu lists these hot drinks without cup sizes.",
  }],
  ["venue-uk-n1002846996", {
    url: "https://www.pier36.co.uk/eat-1-1",
    note: "Pier 36 lists two prices for some coffees on a summer sample menu. It gives no year or coffee sizes. Ask which price applies.",
    columns: "espresso",
  }],
  ["venue-uk-n509085593", {
    url: "https://ploughmanston.com/wp-content/uploads/2026/01/plough-manston-menu-07-01-2026.pdf",
    note: "The Plough in Manston listed tea and coffee at £3.50 each on its January 2026 sample menu. Check current prices.",
  }],
  ["venue-uk-w1060881739", {
    url: "https://www.theraveninn.net/uploads/1/0/6/2/10623697/raven_latest.pdf",
    note: "The Raven’s sample menu lists the cafetière at £4.50 per person. Order at the bar.",
  }],
  ["venue-uk-w414010395", {
    url: "https://www.elmtreeelmton.co.uk/_files/ugd/b7c310_e90c66c089584e50acd0e46601391101.pdf",
    note: "The Elm Tree Inn lists these drinks on its daily and Sunday sample menus. Prices can change.",
  }],
  ["venue-uk-n71543910", {
    url: "https://threehorseshoes.co.uk/menu/",
    note: "Three Horseshoes lists coffee on a sample menu. On Sundays the carvery replaces this menu.",
  }],
  ["venue-uk-w61523348", {
    url: "https://blacksmithsloughborough.co.uk/wp-content/uploads/2024/06/LCP-The-Blacksmiths-Drinks-Menu-A4-1.pdf",
    note: "The Blacksmiths’ 2024 drinks list is marked as a proof. Check these provisional prices with the pub.",
    wine: wineGlasses,
  }],
  ["venue-bri-bgtmn1", {
    url: "https://thestaranddove.com/file/2022/06/Sample-Wine-Menu-June-2022.pdf",
    note: "Star & Dove’s 2022 samples include two 100ml dessert pairings. The menu mentions an optional 10% service charge. Check today’s list.",
    wine: ["50ml", ...wineGlasses],
  }],
  ["venue-mcr-9o4nh4", {
    url: "https://www.carltonclubprestwich.co.uk/bar-tariff.php",
    note: "The Carlton Club lists these prices as July 2024 examples. Annual membership costs extra. Check whether guests can order.",
    wine: ["187ml"],
  }],
  ["venue-uk-n4317791414", {
    url: "https://www.thecliffbarandkitchen.co.uk/images/winelist.jpg",
    note: "The Cliff lists 185ml single servings of red or white at £3.30. The wines depend on the day’s selection.",
    wine: ["175ml", "250ml", "185ml bottle"],
  }],
  ["venue-bri-133fo9t", {
    url: "https://roseandcrownbristol.com/wp-content/uploads/2026/08/a4-summer-web.pdf",
    note: "This Rose and Crown menu is a sample. Contact the pub for the current list before placing preorders.",
  }],
  ["venue-uk-w678022502", {
    url: "https://thewoolpackinn.co.uk/content/uploads/2026/03/A5-BREAKFAST-MENU-Feb-17.pdf",
    note: "The Woolpack Inn lists these drinks on its February 2026 breakfast menu. The 10% service charge is optional.",
  }],
  ["venue-uk-n31399782", {
    url: "https://dukeofcumberland.co.uk/wp-content/uploads/Breakfast-Menu.pdf",
    note: "The Duke of Cumberland lists Turkish tea and coffee at £3.50 each on its breakfast menu. Check breakfast hours before you go.",
  }],
  ["venue-uk-w298212218", {
    url: "https://media.ffycdn.net/eu/mandarin-oriental-hotel-group/d/3ee7e9d5b3904883a1ab440e7c873fc8",
    note: "Mandarin Bar lists three festive cocktails on its November 2026 menu. Food pairings and the £5 charity donation are separate.",
  }],
  ["venue-uk-w305528110", {
    url: "https://www.theancientmarinerinn.co.uk/wp-content/uploads/sites/3/2026/12/The-Ancient-Mariner-Wine-List.pdf",
    note: "The Ancient Mariner lists 500ml wine carafes on its October 2026 menu. The winter drinks are from November 2026. Check availability.",
    wine: ["125ml", "175ml", "500ml Carafe"],
  }],
  [nibley, {
    url: "https://theswanatnibley.co.uk/wp-content/uploads/SWWinter2026.pdf",
    note: "The Swan’s winter 2026 menu includes Chapel Down, mulled wine and Tarquin’s gin with tonic. Ask which are available. The 10% charge for table service is optional.",
    wine: ["125ml", "250ml", "750ml"],
  }],
  ["venue-uk-n12248019901", {
    url: "https://londoncocktailexchange.com/wp-content/uploads/2025/12/RCE-Menu-2025.pdf",
    note: "These prices come from the Royal Cocktail Exchange’s 2025 menu. The same bar now trades as London Cocktail Exchange. Check today’s menu before you go.",
    wine: ["125ml"],
  }],
  [lindisfarne, {
    url: "https://www.inncollectiongroup.com/wp-content/uploads/2026/04/LFI-The-Lindisfarne-Inn-Drinks-Spring-2026-WEB.pdf",
    note: "The spring 2026 list gives separate prices for 50ml of mead and a mead spritz. Irish Coffee includes whiskey. Grand French Coffee includes Grand Marnier. Check today’s list.",
    wine: ["50ml", ...wineGlasses],
    coffee: ["Irish Coffee", "Bailey Latte", "Grand French Coffee"],
  }],
  [brooklyn, {
    url: "https://www.brooklynbar.co.uk/wp-content/uploads/2022/11/EBG_B004-BROOKLYN-COCKTAIL-MENU-1-3-A3-6pp-MAY2022.pdf",
    note: "Brooklyn’s May 2022 menu included two jugs of house mixer with a premium 70cl bottle. It excluded Red Bull. Check today’s prices with the bar.",
  }],
  ["venue-uk-n371063206", {
    url: "http://www.thebrougham.co.uk/uploads/2/8/8/9/28898251/drinks_menu_ed_web.pdf",
    note: "The £35 Jumilla bottle appears on the June 2021 wine list. Ask which bottles are available today.",
  }],
  ["venue-uk-w294924903", {
    url: "https://wheatsheaf-embleton.co.uk/wp-content/uploads/2022/05/Menu-APR-22-2.pdf",
    note: "The 2022 menus listed a half pint of Amstel for £2.40. Check today’s price with the pub.",
  }],
  ["venue-uk-w1413829382", {
    url: "https://www.whiteswanscotter.com/wp-content/uploads/sites/5/2023/05/TWS-Menu-May-2023.pdf",
    note: "The White Swan listed these hot drinks in May 2023. Check today’s selection and prices with the pub.",
  }],
  [deluca, {
    url: "https://delucasbars.com/drinks",
    note: "At DeLuca’s, bottle service includes two jugs of mixer. Red Bull costs extra. The £16 pitchers serve up to four. Punch prices cover the whole bowl.",
  }],
  [vineyard, {
    url: "https://thevineyardnewcastle.co.uk/wp-content/uploads/2022/04/Vineyard-Double-Sided-A4-Menu-11.04.22.pdf",
    note: "The Vineyard’s April 2022 list shows prices from 11am to 9pm. It adds 50p from 9pm to midnight and £1 from midnight to 3am. Check today’s prices.",
  }],
  [manchester, {
    url: "https://thebierkeller.com/wp-content/uploads/2025/06/Shooters-Drinks-Menu-A5-Spread-MAY.pdf",
    note: "The May 2025 Shooters list includes pints and steins. The Lodge lists the cocktails. Both rooms list the martinis and margaritas. Check main bar prices separately.",
  }],
  [wrestlers, {
    url: "https://thewrestlershighgate.com/drinks/",
    note: "The Wrestlers publishes two different wine lists online. Check prices and availability with the pub.",
    wine: ["125ml", "175ml"],
  }],
  [craswall, {
    url: "https://static1.squarespace.com/static/60282abe95d3831c8dd4aced/t/6aadbea0ebacdc5f43ce8795/1789771424107/Updated%2BDrinks%2BMenu%2B%281%29.pdf",
    note: "The Bull’s Head in Craswall published this sample drinks menu in September 2026. Check today’s prices with the pub.",
    wine: ["500ml", "750ml"],
  }],
  ["venue-uk-w1364461483", {
    url: "https://static1.squarespace.com/static/5c6a86d57fdcb81f0e8e3569/t/688a4c7c271c40687881b072/1753894012819/10.png",
    note: "The Boxing Hare publishes a sample wine list. Glasses hold 175ml and carafes hold 500ml.",
    wine: ["175ml", "500ml carafe"],
  }],
  [pilot, {
    url: "https://www.thepilotfolkestone.co.uk/pdfs/thepilot_menu_drinks-hot.pdf",
    note: "The Pilot’s sample menus include winter drinks. The selection depends on season and availability.",
    coffee: ["Cortardo", "Butterscotch Latte"],
  }],
  [notsa, {
    url: "https://notsarestaurants.co.uk/wp-content/uploads/2026/11/Notsa-Christmas-Cocktails-2026-Web.pdf",
    note: "Notsa’s Christmas 2026 menu lists cocktails at £9.95 each or two for £15. Check dates and availability with the bar.",
  }],
  ["venue-uk-w1272117720", {
    url: "https://grouseandale.com/wp-content/uploads/GA-wine-list.pdf",
    note: "The Grouse & Ale sample wine list dates from May 2025. Prices include VAT.",
    wine: wineGlasses,
  }],
  ["venue-uk-n1746078376", {
    url: "https://foxandgooseinnexmoor.co.uk/docLib/16/uploads/published/7468/FoxAndGooseInnParracombeSampleWineList-2024-09-24.pdf",
    note: "The Fox and Goose sample wine list dates from September 2024. Check today’s prices with the pub.",
    wine: [...wineGlasses, "750ml Bottle", "200ml Bottle"],
  }],
  ["venue-uk-w437152055", {
    url: "https://waggonhalam.co.uk/wp-content/uploads/sites/171/2026/07/The-Waggon-Sample-Wine-List.pdf",
    note: "The Waggon’s sample wine list dates from July 2026. Check prices and availability with the pub.",
    wine: wineGlasses,
  }],
  ["venue-uk-w91895083", {
    url: "https://www.thelongsarms.com/menu/wine-menu/",
    note: "The Longs Arms publishes a sample wine list. Prices and availability can change.",
    wine: ["125ml", "175ml"],
  }],
  ["venue-uk-w675202280", {
    url: "https://www.redlioncheveley.com/menu",
    note: "The Red Lion publishes a sample menu. Check prices and availability with the pub.",
    coffee: ["Liqueur Coffee"],
  }],
  ["venue-uk-n1037254664", {
    url: "https://felinfachgriffin.co.uk/More_about_wine.aspx",
    note: "The Felin Fach Griffin lists example wines. Ask which measure each price covers.",
  }],
  ["venue-uk-w533356969", {
    url: "https://www.walnuttreeworlington.co.uk/assets/walnut-breaky-for-pdf-postld-2024.pdf",
    note: "The Walnut Tree’s sample breakfast menu dates from August 2024. It asks for orders before 11am. Check breakfast hours with the pub.",
    coffee: ["Decaff"],
  }],
  ["venue-uk-n400789627", {
    url: "https://www.theswordinnhand.co.uk/assets/img/dessert-menu-october-2026.png",
    note: "The Sword Inn Hand lists these drinks on its sample dessert menu. The 10% service charge is optional. Espresso sizes are not stated.",
    coffee: ["The Sword Inn Hand Irish Coffee", "Liqueur Coffee"],
    columns: "espresso",
  }],
  ["venue-uk-w1078778803", {
    url: "https://theroyaloaktetbury.co.uk/drinks-menu",
    note: "The Royal Oak publishes a sample drinks menu. It gives two draught prices without naming the sizes.",
    wine: wineGlasses,
    columns: "draught",
  }],
  ["venue-uk-w1076489846", {
    url: "https://www.thebushinnmorwenstow.com/menu",
    note: "The Bush Inn publishes a sample wine list. Ask which wines are available today.",
    wine: [...wineGlasses, "20cl mini"],
  }],
]);

export function isSampleCoffee(venueId: string, url: string | null, label: string): boolean {
  const sample = sampleLists.get(venueId);
  return sample?.url === url && sample.coffee?.includes(label) === true;
}

const menuNotes = new Map<string, string>([
  ["venue-ie-n11435282927", "These cocktails are on the Woodberry Grill menu at Arena 7. At busy times, tables have a 2½ hour limit."],
  ["venue-ie-w826248291", "The Green Bar lists six winter warmers. Ask at the bar about seasonal availability."],
  ...decemberMenuNotes,
  ["venue-uk-n291304778", "The Gary Cooper lists two Greene King IPAs. The regular IPA is 3.4%. The guest IPA, including the third of a pint, is 3.6%. Check availability at the bar."],
  ["venue-uk-n1436288414", "The July 2026 menu shows full prices. Two for one all day, every day. Order two of the same eligible cocktail or mocktail. Sharing serves are excluded. The Lip Sharer includes six Tequila Rose shots. The December offer lists MiXR prices all day Monday to Thursday. Pay £4.45 for a pint, £4.75 for a glass of wine or £3.45 for bottled Corona. On Fridays a bottle of Vinuva Prosecco is £20. Check eligible drinks and holiday dates with the bar."],
  ["venue-uk-n261743426", "Some prices come from the October 2021 and December 2022 tariffs. The £5.80 Guinness is from the April 2026 menu. Check current prices at the bar."],
  ["venue-uk-n28345948", "The Woolly Sheep prices include a 2025 menu and a separate undated list. Regular soft drinks have no printed volume. Ask which flavours and prices apply today."],
  ["venue-uk-n3189512571", "The Balcony Bar lists bombs at £2.50 each and cocktail jugs at £10 each."],
  ["venue-uk-w1043791458", "We assume pints for Impossibrew IPA and NuWave Lager. The Imperial Arms lists Three Spirits on the rocks or with a mixer. Ask about mixer charges."],
  ["venue-uk-w205408905", "The Light Bar takes cards only and adds a discretionary service charge. The Copper Bar serves only POSH and Camden on draught. The Timber Loft serves only Asahi and Camden on draught. Where doubles are standard, mixers cost £3.50 extra. Vintages may change. The Other Sparkling list gives no sizes."],
  ["venue-uk-w232946880", "The Pheasant lists draught prices without sizes, so we assume pints. Tea and coffee come with homemade amaretti biscuits. Ask which ales are available."],
  ["venue-uk-w309216709", "Five’s also offers half pints. We assume pints for beer and cider without a printed size. Check the serving before ordering."],
  ["venue-uk-w492644797", "The Errigle lists 175ml glasses separately. Some wine prices have no stated serving size."],
  ["venue-uk-w70298958", "The Neck Oil prices come from a menu file created in May 2026. The dessert menu lists a discretionary 12.5% service charge."],
  ["venue-uk-w815659597", "Paternoster Tavern’s earlier menu lists £5 pints. Check today’s prices at the bar. The menu includes VAT and adds a discretionary 12.5% service charge. The tavern is cashless. The £4 espresso has no stated size. The double is £4.50."],
  ["venue-uk-w155000474", "The Doyen’s menu file is labelled January 2026. Check availability and current prices with the bar."],
  ["venue-uk-w736600487", "The Poet lists beer prices without sizes. We assume pints for those prices. The bar adds a discretionary 10% service charge for groups of six or more."],
  ["venue-uk-n1615888475", "The Chelsea lists wine by the glass separately. Some prices on the December menu have no stated measure."],
  ["venue-uk-n13233166101", "The Ram Bar lists four-pint jugs and two-pint sharing cocktails. The menu also lists two spritzes for £10 or two sharing cocktails for £13.99. A dash is a mixer measure."],
  ["venue-uk-w223734495", "The Farmers Union lists bombs and shooters at £3.90 each or two for £5. Ask the bar for the other flavours. We assume pints for the alcohol-free beers with no stated measure."],
  ["venue-bhm-1wqg66y", "Saint Paul’s House includes VAT and adds a discretionary 10% service charge. Check today’s prices against the February 2026 menu."],
  ["venue-ie-n12339780852", "The wine list gives drink-in prices. Take €15 off for takeaway unless the wine is marked drink-in only. The evening wine bar takes walk-ins only."],
  ["venue-ie-n1263991636", "The Graduate lists Hot Whiskey, Irish Coffee, Hot Port, Black Barrel Hot Apple Toddy and Birdhouse Irish Coffee as winter warmers."],
  ["venue-ie-n697570678", "The restaurant lists a main course minimum and a 10% service charge for parties of five or more. Ask if these apply to drinks alone. Vintages can change."],
  ["venue-ie-n7017217477", "The Big Romance changes its draught beers regularly."],
  ["venue-ie-w177705346", "The Oyster House lists its June 2026 drinks menu from noon to 8.30pm. The breakfast menu lists tea, coffee and orange juice. Orange juice is €3.95 at breakfast and €3.50 on the drinks menu."],
  ["venue-ie-n9925226609", "Taylor’s lists full prices. It offers 20% off cocktails and pitchers Sunday to Thursday, except on bank holiday Sundays."],
  ["venue-ie-w1050331704", "Mabel Lane serves breakfast from 9am daily. Hot drinks and iced coffee use the breakfast list. Alternative milks and syrups cost €0.60 extra. Alcoholic drinks use the dessert list."],
  ["venue-ie-n4038480265", "The Brook Inn lists separate bar prices for hot drinks. Hot breakfasts include tea or coffee."],
  ["venue-ie-n2688905835", "The Strand lists hot drinks on the dinner menu from 4pm. The €2.60 coffee and €6.20 liqueur coffee come from an earlier menu. Check availability."],
  ["venue-ie-n5008337294", "The Empty Glass prints “pb” beside these wine prices. Ask the bar which serving that means."],
  ["venue-ie-w96255067", "The Cow adds 12.5% service to tables of five or more."],
  ["venue-ie-n467744860", "Prices exclude service. The Old Storehouse takes walk-ins only. The kitchen opens from noon to 9pm Monday to Thursday and 11am to 9pm Friday to Sunday."],
  ["venue-ie-n467744856", "The December 2025 dessert menu adds 12.5% service to tables of four or more. The Celt does not split bills for these tables."],
  ["venue-ie-n5155648422", "The Market Bar adds an optional 12.5% tip to every bill. Ask staff to remove it. The pub directs guests to its Christmas menu for current prices."],
  ["venue-ie-n4249403390", "House Dublin adds an optional 12.5% service charge for tables of six or more. The breakfast list gives tea at €3.50 and herbal tea at €4. Breakfast runs from 8am to 11am Monday to Saturday and 9am to 11am on Sunday."],
  ["venue-ie-n9238631400", "IdleWild adds an optional 12.5% tip to table bills. All of it goes to staff. Ask your server to remove it."],
  ["venue-ie-w252812519", "Mema’s adds an optional 10% service charge to tables of six or more."],
  ["venue-ie-w250345931", "The Dublin menu adds an optional 12.5% service charge for parties of five or more. Coffee prices vary between menus. Hot chocolate is €5.60 online and €5.95 on the winter dessert list."],
  ["venue-ie-w449880747", "The West says its menu and prices can change with the seasons."],
  ["venue-ie-n298721803", "Hot chocolate comes from the January 2025 breakfast menu. Breakfast runs from 10am to noon Monday to Saturday. The menu says no alcohol before 10.30am. The 6 February 2026 list prices Jameson Irish Coffee at €9.95. Prices may change. There is no service or live music charge. Tips go through a separate card terminal or in cash."],
  ["venue-ie-w80567253", "The September 2026 drinks list charges 50c extra for oat or almond milk. The Guinness 0.0 pint, Espresso Martini, Mojito and Whiskey Sour come from the February list. Aperol Spritz, Margarita and Old Fashioned come from the August menu."],
  ["venue-ie-n10699763484", "The terrace serves drinks daily from 11am to 9pm and hot food from noon. Most aperitifs, port and sherry are 71ml. The coffee menu gives one price for single or double espresso. Syrup costs 50c extra, an extra shot €1 and plant milk 80c."],
  ["venue-ie-w52304330", "The wine and cheese shop adds €10 corkage to bottles bought to drink on site. The drinks list gives no measures for the German beers from the fridge."],
  ["venue-ie-n652953542", "The Sligo menu has a December 2025 link. Check current prices at the bar."],
  ["venue-ie-n598519953", "The Eagle says the menu can change with the seasons and availability."],
  ["venue-ie-w372124632", "The café lists a single espresso at €2 and Sweet Espresso with condensed milk at €3.50."],
  ["venue-ie-n569979277", "The Palm’s 2026 menu gives two prices without measures for most draught beers. Ask at the bar which sizes they cover."],
  ["venue-ie-n1515997591", "The cocktail list changes as drinks sell out. Ask at the bar for current beer and wine prices."],
  ["venue-ie-w279140841", "The file labelled January 2026 specifies 33.5ml for a single spirit measure. The Midleton Very Rare release depends on the year."],
  ["venue-ie-n10001219786", "McMunn’s lists glass, pint and bottled cider separately. A pint bottle and a draught pint have different prices."],
  ["venue-ie-n446785628", "Fidelity’s beer list can change. Sister7 adds 12.5% service to food for tables of six or more. The Christmas menu costs €55 per person. It is available for four or more and compulsory for groups of six."],
  ["venue-ie-w555548153", "The draught list distinguishes a glass from a pint. Some limited whiskies are available on request."],
  ["venue-ie-n2457893964", "The drinks file was created in November 2025. The prosecco price comes from a separate wine list."],
  ["venue-ie-n2860454401", "Molloy’s lists draught and packaged drinks separately. It gives no size for the draught beers."],
  ["venue-ie-w436623985", "The file labelled February 2026 prices prosecco by the 20cl and 75cl bottle. The Pornstar Martini includes a shot of prosecco."],
  ["venue-ie-w270968057", "The draught list gives two prices without serving sizes. Ask which size each price covers. The food menu with coffees is a sample."],
  ["venue-ie-w281772553", "The Swan’s whiskey list gives prices without measures."],
  ["venue-ie-n12170327422", "These prices include the winter 2026 list at No. 27. Ask which seasonal cocktails are available."],
  ["venue-ie-n5581103828", "Baileys Coffee and Regular Hot Chocolate appear under Winter Warmers. Check seasonal availability at Crown Bar."],
  ["venue-ie-n1835875195", "Trade House Central offers decaf tea and coffee on request."],
  ["venue-ie-w228968686", "The cocktail menu file was created in 2025. Check current prices and availability at 4 Dame Lane."],
  ["venue-ie-w597489937", "Treaty City’s rotating draught changes at The Curragower. Ask which beer is on tap."],
  ["venue-ie-n1908063400", "The Black Bull Inn groups its cocktails by season. Check which drinks are available today."],
  ["venue-ie-w1532670313", "Bunkers lists these hot drinks with breakfast, served daily from 9am to 12.30pm. Syrup for a latte or cappuccino costs 95c extra."],
  ["venue-ie-w231199022", "JL O’Neill lists the drinks with its dinner menu. Food is served from noon to 9pm daily. Prices exclude service."],
  ["venue-ie-n4710373867", "Fitzgerald’s takes walk-ins only. It opens at 4pm Monday to Thursday, 3pm Friday and 2pm on weekends. Holiday hours may vary. Negroni, Jameson, Redbreast (€12.50) and Ginger Beer/Ale are from the 2025 list. Other prices are from October 2026."],
  ["venue-ie-w283771391", "The dinner menu adds 12.5% service for groups of six or more and says bills cannot be split. The pub also lists drinks on separate undated pages. Check current choices at the bar."],
  ["venue-ie-w229061164", "Slattery’s on Capel Street lists Irish Coffee, Prosecco and Mimosa with breakfast. Breakfast starts at 9am Monday to Saturday and 12.30pm on Sundays."],
  ["venue-ie-n10601110758", "Café en Seine lists Biscoff & Barrell at lunch and dinner. Confirm the weekday lunch start (11.30am or noon). Lunch ends at 2.45pm and excludes bank holidays. Dinner runs 4pm to 9pm on weekdays and 5pm to 9pm on weekends and bank holiday Mondays. Tables of six or more pay 12.5% service."],
  ["venue-ie-n2004657419", "Dining at The Legal Eagle? Dinner requires two starters or one main per person. Sunday dining requires three snacks or small plates, or one roast per person. Sunday tables pay 10% service. Dinner and Christmas group menus add 12.5% for five or more."],
  ["venue-ie-w352173368", "Sullivan’s lists Coke, Sprite and Fanta at €6.50 on its website and €3.50 in its PDF. Check the price at the bar. Order there or by QR code at the table. Rotating beers appear on the specials boards."],
  ["venue-ie-n5073432440", "Urban Brewing rotates its draught beers. The list gives two beers for tap 5. Ask which one is on. Wines and vintages can change."],
  ["venue-ie-n941319049", "McNeill’s adds 10% service for groups of five or more. The Thursday steak and family offers let you add a pint or house wine. The menus disagree on the supplement (€5.50 or €6), so check with the pub."],
  ["venue-ie-n4799036110", "Some prices come from the April 2026 menu at The Bridge 1859. Check current prices with the pub."],
  ["venue-e7wfn7", "The Coach & Horses lists Guinness 0.0, Corona 0.0 and Lucky Saint without measures. Their pint sizes are assumed. Guest taps can change."],
  ["venue-xdrh5t", "The Gladstone Arms offers 125ml glasses on request. The wine list gives a 125ml price only for Prosecco Portenova."],
  ["venue-uk-w143471965", "The Runner’s November 2025 menu lists syrup at 50p and an extra espresso shot at 80p. Check current prices at the bar."],
  ["venue-uk-w523401631", "Gomshall Mill lists tonic at £3.60 extra with either alcohol-free spirit. The menu has no effective date. Check current prices at the bar."],
  ["venue-uk-w131345429", "The menu file was created in 2025 and has no effective date. The Guinness pint was listed later. Check prices and port measures at the bar."],
  ["venue-uk-w90830735", "St Christopher’s drinks menu has no effective date. Some drinks rotate. Check current prices and serving sizes at the bar."],
  ["venue-uk-w979332633", "Y Talbot’s August 2026 menu gives glasses in ml. Some other wine prices have no size. Check the serving at the bar."],
  ["venue-uk-w601313370", "The White Lion in Cerrigydrudion lists mixers separately. The July 2026 menu omits sizes for draught and alcohol-free beers and ciders."],
  ["venue-uk-w169291627", "Ye Three Lords’ January 2026 menu says prices can rise on event nights. Guest taps change. The 30% takeaway discount is for single cans."],
  ["venue-uk-w174015901", "Old Red Lion’s September 2026 menu lists Guinness at £6.20 a pint. A later listing gives £6. Ask which cask beers and cider flavours are available."],
  ["venue-uk-w286088040", "The Queen Elizabeth lists glass and pint measures for soft drinks. Check which size the single Sprite and Fanta price covers."],
  ["venue-tih8y3", "Some prices come from The Surprise’s autumn 2026 list. The December list omits these drinks or measures. Check availability at the bar."],
  [bellAndCrownZeals, "The Bell & Crown’s July 2026 list includes Mahou, Thatchers Gold and Kicking Goat. The December list has different taps. Check what’s on today."],
  ["venue-uk-w849476803", "These prices are from The Rostrevor Inn, home of Crawford’s Bar at 33–35 Bridge Street."],
  [napoleons, "Napoleons is for visitors aged 18 and over. Register at reception. Bring photo ID if you look under 25. Ask about entry charges."],
  [johnnys, "These prices are from July 2022. Johnny’s opens for events and private hire. Check opening times and ticket requirements before visiting."],
  [noels, "The July 2026 menu lists Madri and Pravha at £4 for a half pint. It gives no size for the £6.50 prices. Check the measure with Noel’s."],
  [northLane, "No 14 publishes a sample wine list. Its Wines of the Month panel does not name a month. Check today’s selection and prices with the restaurant."],
  [cavells, "Cavells serves these breakfast drinks from 9am to 11.30am Monday to Saturday and from 10am to noon on Sundays."],
  ["venue-uk-w80119792", "The wine list dates from May 2019 and the dessert menu from February 2024. Check today’s prices with The Waterside."],
  ["venue-uk-n771112360", "The Wheatsheaf dated its price list 17 October 2022. The wine columns do not specify glass sizes."],
  ["venue-uk-w729328385", "The Kings Arms lists wine prices without serving sizes. Check the measures with the pub."],
  [angelHouse, "The café prices are from the Angel House sample menu. It opens Wednesday to Saturday, 9am to 4pm."],
  [enstone, "The Crown Inn publishes a sample wine list. The 12.5% service charge is optional."],
  [woodstock, "The Crown publishes sample menus. Check prices and availability with the pub."],
  [ewhurst, "The drinks list includes a sample menu from October 2026 and older prices from May 2024. Local Ale changes. A 50ml spirit costs £4 extra."],
  [whiteHart, "The White Hart lists hot drinks and half pints of fruit juice on its breakfast menu."],
  [whiteHorse, "New London Light prices exclude the mixer. The children’s menu lists the Cawston Press pouches and glass of milk."],
  ["venue-uk-w696102275", "The Cat & Custard Pot adds an optional 12.5% service charge."],
  [boteco, "Boteco do Brasil in Glasgow adds a 10% service charge to the bill."],
  [bridgwaterTariff.venue, "These are Lions Club prices. Check guest access and current prices with the club. It takes cash and cards."],
  [crucible, "The Crucible is for over 18s. Non-members need a £5 guest pass per person per visit. Table hire costs extra."],
  ["venue-uk-n806171946", "Three Jolly Sailors adds an optional 12% service charge for tables of eight or more. Oat milk costs 80p extra, coffee syrups £1 each and coffee liqueurs £2.80 per measure. Doubling any spirit costs £3 extra."],
  ["venue-uk-w284422200", "Bottled Coke costs 50p extra at Finnegan’s Inn. The mixer price is separate."],
  [littleMill, "The Little Mill Inn publishes a sample wine list. Check prices and availability with the pub."],
  ["venue-uk-n14514322701", "At Bar Dos, the 10% service charge is optional."],
  ["venue-uk-n2612902271", "At The Oxford Wine Cellar, the 10% service charge is optional."],
  ["venue-uk-n6573433987", "Bottle service at Casa del Fuego includes a draught mixer."],
  ["venue-uk-w1348086035", "This drinks menu is for The Snug at The Plough. Other rooms may have different prices."],
  [karaoke, "K2 lists Christmas cocktails. It adds 12.5% service to all bills from 16 November to 31 December 2026. The usual 7.5% service charge is optional."],
  [rivoli, "The Rivoli Bar’s December 2026 specials have a £30 minimum spend per person. The January 2025 menu listed a £23 minimum. The 12.5% service charge is optional."],
  ...Array.from(sampleLists, ([id, sample]) => [id, sample.note] as const),
  [kingsHeadWinchmore, "The wine list uses letter codes. Ask the bar for glass and bottle sizes."],
  ["venue-uk-w118719811", "The Bell uses a sample menu for some alcohol-free drinks. Check the 125ml Nooh rosé price as the winter list differs. The 12.5% service charge is optional for groups of four or more."],
  ["venue-1hkvco4", "Blue Boar includes VAT. The 12.5% service charge is optional."],
  ["venue-uk-n623428274", "The Riverfront’s 12.5% service charge is optional. Ask the bar for wine glass sizes."],
  ["venue-uk-n12699215396", "Nor’ Loft’s 10% service charge is optional. Each whisky flight includes three 25ml measures."],
  [sideHustle, "Side Hustle listed two seasonal margaritas at £18 each in June 2024. Check availability. The 15% service charge is optional."],
  [radioRooftop, "Radio Rooftop’s wine vintages can change. The 13.5% service charge is optional. Flight prices cover all three servings."],
  ["venue-uk-w442505198", "Hasland Hops lists the same £5 price for a half and a full pint of Cruzecampo. Check the measure at the bar."],
  ["venue-uk-w1116079927", "The Maghera Inn lists Gordons in its No & Low section. Check the alcohol content and spirit measures at the bar."],
  ["venue-uk-n960932609", "Bellini’s lists six draught pints at £5.10 each. Guinness 00 has no printed size, so we assume a pint. The wine list marks some pours as 1/4 without a volume. Check the measure with the bar."],
  ["venue-uk-n2294479025", "O’Connor’s lists mixers separately. Ask the bar about gin measures and the wine of the month."],
  ["venue-uk-n12360296201", "The Mirror Bar adds an optional 12.5% service charge. Prices include VAT. You can ask for a 125ml glass of wine."],
  ["venue-uk-w488084613", "Mixers cost £2 where required. Spirits are 25ml singles or 50ml doubles where shown. Ask for half pints, 125ml still wine or free tap water. Check the serving with the bar where no size is shown. Prices include VAT."],
  ["venue-uk-n6223341226", "Reubens lists several prices without sizes. Check wine and spirit measures with the bar. A mixer costs £2 extra."],
  ["venue-uk-w105789382", "The Turf’s June 2026 wine list gives several prices without sizes. Check seasonal opening and availability before you go."],
  [backLane, "The Back Lane Tavern publishes a sample wine list. Check prices, carafe sizes and availability with the pub."],
  [willian, "The Fox listed liqueur coffees in March 2025 and limited stock of Minuty in August 2025. Ask what’s available today."],
  ["venue-uk-w206549732", "Gingers at the Embassy serves breakfast to the public Wednesday to Friday 9am to 2pm, Saturday 8.30am to 2pm and Sunday 8.30am to noon."],
  ["venue-uk-w98700378", "The Black Bull’s single prosecco price dates from October 2019. Check today’s price and measure with the pub."],
  ["venue-uk-w96464949", "This list includes prices from the Iron Duke’s January 2026 winter menu. Check seasonal availability with the pub."],
  ["venue-uk-w925812283", "The Wheel lists summer cocktails without exact dates. Check availability with the pub."],
  [meatAndBarrel, "Meat and Barrel’s November 2020 menu lists a Pimm’s jug and a £6 tasting paddle. The paddle includes three one-third pints. Check today’s prices with the pub."],
  ["venue-uk-w1296824569", "The Red Lion listed seasonal cocktails in August 2025. Check which are available today."],
  ["venue-uk-n5735120926", "Bora Bora’s July 2021 list includes the Superberry mocktail. Each jug price covers a whole jug. Check today’s menu with the bar."],
  ["venue-uk-n476024936", "The November 2022 menu advertised 30% off cocktails all day and two for one from 4.30pm. Friday ran from 2.30pm to 4.30pm instead. Other days ended at 10pm, except Thursday at midnight. Check today’s offers and prices."],
  ["venue-uk-w915475128", "The Bell’s menu mentions a 10% service charge. It also describes service as optional. Ask what applies to your order."],
  ["venue-uk-n14170132810", "Bondi Green lists seasonal drinks and a £9.80 Cordon Cut without a serving size. It mentions an optional £1 donation per person from 19 to 31 December. Marshmallows cost £1 extra."],
  ["venue-uk-n14486188067", "Two Drops lists winter specials on its December 2026 menu. Card only. The 13.5% service charge is optional."],
  ["venue-uk-w127099420", "Classic cocktails cost £12.75 each. Two for one on Fridays. Closed on 1 January. The menu gives no size for some beers and ciders, so we assume a pint."],
  ["venue-uk-n1122370186", "The Chequer Inn gives no size for several draught drinks, so we assume a pint. The menu gives no volume for half serves of Bitburger Drive or soft drinks."],
  ["venue-uk-n5869015353", "The single malt of the moment changes at Biblos. Ask which whisky is available."],
  [duckAndTipple, "Duck and Tipple lists small and medium wines without volumes. Ask what’s on the £4.60 Tipple Tap before ordering."],
  ["venue-uk-w1504147535", "The Three Horseshoes adds a discretionary 12.5% service charge. The guest ale changes. Ask which ale is on tap."],
  [georgeStreet, "The July 2026 George Street menu advertises 50% off cocktails, including alcohol-free and sharing options. Prices are as printed. Check the discount with the bar."],
]);

export function venueMenuNote(venueId: string | undefined): string | null {
  return venueId ? menuNotes.get(venueId) ?? null : null;
}

// These sources supply menu prices only. An optional service charge on its own does not restrict a regular price.
const menus = new Map([
  ["https://radiorooftop.com/radiomenus/", radioRooftop],
  ["https://coppercats.uk/", copperCats],
  ["https://www.themaltlounge.co.uk/wp-content/uploads/2023/08/The-Malt-Spirits-Menu.pdf", maltLounge],
  ["https://thestaranddove.com/file/2022/06/Sample-Menu-June-2022.pdf", "venue-bri-bgtmn1"],
  ["https://k2karaoke.com/drink/", karaoke],
  ["https://www.theancientmarinerinn.co.uk/wp-content/uploads/sites/3/2026/11/mwje8g5p_The_Ancient_Mariner___Winter_Drinks_List-1.pdf", "venue-uk-w305528110"],
  ["https://thebierkeller.com/wp-content/uploads/2025/06/Bierkeller-Lodge-Beer-Cocktails-Menu-MAY.pdf", manchester],
  ["https://www.thepilotfolkestone.co.uk/pdfs/thepilot_menu_cocktails.pdf", pilot],
  ...Array.from(sampleLists, ([id, sample]) => [sample.url, id] as const),
  ["https://johnnys-morecambe.com/wp-content/uploads/2022/07/WEB_JNY006_drink_V2.pdf", johnnys],
  ["https://noelsbar.co.uk/wp-content/uploads/2026/07/Noels-Cocktail-2026-Final-web_compressed.pdf", noels],
  ["https://noelsbar.co.uk/wp-content/uploads/2026/07/Noels-Cocktail-2026-web_compressed.pdf", noels],
  ["https://no14northlane.co.uk/wp-content/uploads/2026/03/Wine-List-new-2026.pdf", northLane],
  ["https://www.cavellscafebar.com/menu-1", cavells],
  ["https://www.crowninn.net/wp-content/uploads/sites/2/2026/12/Angel-House-Menu-1.pdf", angelHouse],
  ["https://static1.squarespace.com/static/69c57f508e01400c187a7c2a/t/6a33cc42c3d9655bb3439c09/1781779522787/Crown-Wine-List-2026+%281%29.pdf", enstone],
  [woodstockDrinks, woodstock],
  ["https://thecrownwoodstock.com/menus/wine.pdf", woodstock],
  ["https://bullsheadinn.com/wp-content/uploads/Menus/Bulls-Head-Inn-Drinks_Menu.pdf", ewhurst],
  ["https://bullsheadinn.com/wp-content/uploads/2024/05/DRINKS-MENU-Bulls-Head-Inn-_May-2024_FINAL.pdf", ewhurst],
  ["https://whitehartstaustell.co.uk/wp-content/uploads/2026/06/WhiteHart-Non_Residents_Breakfast_Menu_2026_TBC.pdf", whiteHart],
  ["https://www.botecodobrasil.com/_files/ugd/e882b5_bed43cc5b63041ed84bf6c84183eaf70.pdf", boteco],
  ["https://www.botecodobrasil.com/_files/ugd/e882b5_b130eb73439c4875a36575d58db8db59.pdf", boteco],
  ["https://cruciblesports.co.uk/newbury/wp-content/uploads/2026/05/Newbury-Drinks-Menu.jpeg", crucible],
  ["https://thelittlemillinn.co.uk/eat-drink", littleMill],
  ["https://k2karaoke.com/wp-content/uploads/2025/11/k2karaoke-2511-drinks-web.pdf", karaoke],
  ["https://k2karaoke.com/wp-content/uploads/2025/08/k2-karaoke-2508-drinks.pdf", karaoke],
  ["https://www.theritzlondon.com/secret-garden-and-rivoli-bar-wine-and-spirits-menu", rivoli],
  ["https://www.theritzlondon.com/secret-garden-and-rivoli-bar-cocktail-and-food-menu", rivoli],
  ["https://www.theritzlondon.com/content/uploads/2024/12/The-Rivoli-Bar-January-Menu-2025.pdf", rivoli],
  ["https://www.theritzlondon.com/content/uploads/2026/06/The-Rivoli-Bar-Secret-Garden-Menu-Drinks.pdf", rivoli],
]);

function namedMenuRestriction(sourceUrl: string, drinkLabel: string, category: unknown, servingSize: unknown): string | undefined {
  if (sourceUrl === "https://www.jamesplaces.com/assheton-arms/wp-content/uploads/sites/11/2026/12/07364-Assheton-Arms-Drinks-Menu-Update-July26-WEB.pdf" &&
      servingSize === "200ml" && category === "wine" &&
      asshetonWines.has(drinkLabel)) return asshetonArms;
  if (sourceUrl === "https://chezburtonwaitingroom.com/wine-list/" &&
      sparklingWines.has(drinkLabel)) return waitingRoom;
  if (sourceUrl === leedsBar && ciderAndShandy.has(drinkLabel)) return napoleons;
  if (sourceUrl === "https://www.idealcollection.co.uk/app/uploads/2019/01/WH-Drinks-List-2.pdf" &&
      (drinkLabel === "Glass of Milk" || drinkLabel.startsWith("Cawston Press ") ||
      drinkLabel.startsWith("New London Light 0% "))) return whiteHorse;
  return undefined;
}

export function menuOnlyVenue({ sourceUrl, drinkLabel, category, servingSize, observedAt }: Record<string, unknown>): string | undefined {
  const menu = typeof sourceUrl === "string" ? servingMenus.get(sourceUrl) : undefined;
  if (menu && (menu.observedAt === undefined || menu.observedAt === observedAt) &&
      (menu.scope === "whole-menu" || hasPrintedMeasure(menu, category, servingSize, drinkLabel))) return menu.venue;
  if (sourceUrl === kingsHeadDrinks && isWinchmoreWineCode(category, servingSize)) return kingsHeadWinchmore;
  if (sourceUrl === "https://angelinnpub.co.uk/wp-content/uploads/2026/09/Wine-List-September-2026.pdf" &&
      servingSize === "Not stated") return shoebury;
  if (sourceUrl === sideHustleDinner && typeof drinkLabel === "string" && seasonalMargaritas.has(drinkLabel)) return sideHustle;
  if (sourceUrl === "https://theredlionrothwell.co.uk/menus?menu=drinks" && drinkLabel === "Nojito") return "venue-uk-n678290897";
  if (sourceUrl === paddleMenu && drinkLabel === "Taster Paddle") return meatAndBarrel;
  // This list also has two named beer pints. Its house tap gives no beer style.
  if (sourceUrl === duckDrinks && (category === "soft-drink" || drinkLabel === "Tipple Tap" ||
      drinkLabel === "Orchard Thieves")) return duckAndTipple;
  // The December sample and the earlier readings share a URL.
  if (sourceUrl === "https://backlanetavern.co.uk/menu/" && observedAt === "2026-12-26T05:40:24.464Z") return backLane;
  if (sourceUrl === "https://www.foxatwillian.co.uk/media/5vibf50h/the-fox-drinks-menu.pdf" && drinkLabel === "Rose et Or Chateau Minuty") return willian;
  // Only the measured wines and priced bottles on this list have ordinary prices.
  if (sourceUrl === georgeStreetMenu && (category !== "wine" || servingSize === "Not stated")) return georgeStreet;
  if (typeof sourceUrl !== "string") return undefined;
  const named = typeof drinkLabel === "string" ? namedMenuRestriction(sourceUrl, drinkLabel, category, servingSize) : undefined;
  return named ?? menus.get(sourceUrl);
}

function isSpirit(category: unknown): boolean {
  return category === "gin" || category === "rum" || category === "vodka" || category === "whisky";
}

/** These menus print prices in columns but omit some or all measures. */
export function hasRestrictedMenuColumn(
  venueId: string, url: string, category: unknown, column: unknown, drinkLabel: string, priceGbp: unknown,
): boolean {
  if (venueId === "venue-uk-w131345429") {
    return servingMenus.get(url)?.venue === venueId && category === "wine" && (column === 1 || column === 2 || column === 3) &&
      (drinkLabel === "Ferreira Tawny NV" || drinkLabel === "Ferreira Late Bottle Vintage 2016");
  }
  if (venueId === enstone) return category === "wine" && (column === 2 || column === 3);
  if (column !== 1 && column !== 2) return false;
  const menu = servingMenus.get(url);
  if (menu?.venue === venueId && menu.scope === "whole-menu" && menu.pricePairs) {
    return menu.pricePairs.some(([type, name, first, second]) =>
      category === type && drinkLabel === name && priceGbp === (column === 1 ? first : second));
  }
  if (venueId === rBar) {
    return (category === "other" && drinkLabel === "Take Pineapple Tequila") ||
      (category === "alcohol-free" && drinkLabel === "Three Spirit Livener");
  }
  const columns = sampleLists.get(venueId)?.columns;
  if (columns === "espresso") return category === "coffee";
  if (columns === "draught") return category === "beer" || category === "other";
  if (venueId === angelHouse) return category === "coffee";
  return venueId === woodstock && url === woodstockDrinks && isSpirit(category);
}

type MeasureRule = (category: unknown, size: string, drinkLabel: string) => boolean;

function wineSizes(...sizes: string[]): MeasureRule {
  return (category, size) => category === "wine" && sizes.includes(size);
}

function tapPint(category: unknown, size: string): boolean {
  return (category === "beer" || category === "other") && size === "Pint";
}

// Look up only the measures that need special treatment at this venue.
const restrictedMeasures = new Map<string, MeasureRule>([
  [kingsHeadWinchmore, isWinchmoreWineCode],
  [tiltedWig, (category, size) => category === "soft-drink" && size === "Pot"],
  [bristolKaraoke, (category, size) =>
    (isSpirit(category) && size === "700ml") || ((category === "cocktail" || category === "soft-drink") && size === "1L")],
  [copperCats, tapPint],
  [rBar, (category, size, label) => {
    if (category === "shot") return label === "Baileys" && size === "50ml";
    if (isSpirit(category)) return size === "25ml" || size === "50ml";
    return category === "cocktail" && size === "50ml";
  }],
  [maltLounge, (category, size) => (isSpirit(category) && size === "50ml") || (category === "whisky" && size === "Bottle")],
  [barts, (category, size) => (category === "beer" || category === "alcohol-free") && size === "33cl"],
  [meatAndBarrel, (category, size) => category === "beer" && size === "3 x 1/3 pint"],
  [duckAndTipple, (category, size) => category === "soft-drink"
    ? size === "Regular" || size === "Pint"
    : tapPint(category, size)],
  [nibley, (category, size) => category === "gin" && (size === "25ml" || size === "50ml")],
  [brooklyn, (category, size) => size === "70cl" &&
    (category === "vodka" || category === "rum" || category === "whisky" || category === "other")],
  [lindisfarne, (category, size) => category === "other" && (size === "Spritz" || size === "50ml")],
  [waitingRoom, wineSizes("200ml")],
  [asshetonArms, wineSizes("200ml")],
  [backLane, wineSizes("125ml", "175ml", "Carafe")],
  [willian, wineSizes("125ml")],
  [vineyard, (category, size) => category === "shot" && size === "Tray of 5 shots"],
  [manchester, tapPint],
  [deluca, (category, size) => (isSpirit(category) && size === "Bottle") ||
    (category === "cocktail" && (size === "Serves 6" || size === "Serves 8"))],
  [notsa, (category, size) => category === "cocktail" && size === "Each"],
  [craswall, tapPint],
  [napoleons, (category, size) => category === "other" && size === "Pint"],
  [northLane, wineSizes("125ml", "175ml", "200ml")],
  [noels, (category, size) => {
    if (category === "wine") return ["50ml", "125ml", "175ml", "250ml", "375ml bottle", "500ml bottle"].includes(size);
    return (category === "vodka" || category === "whisky") && (size === "25ml" || size === "50ml");
  }],
  [johnnys, (category, size) => {
    if (category === "wine") return ["125ml", "175ml", "250ml"].includes(size);
    if (category === "other") return size === "Pint" || size === "4 Pint Jug";
    if (category === "soft-drink") return size === "330ml bottle";
    if (category === "shot") return size === "Bomb";
    return category === "beer" && size === "Pint";
  }],
  [cavells, (category, size) => {
    if (category === "coffee") return size === "small" || size === "2oz";
    return (category === "soft-drink" && size === "small") || (category === "other" && size === "for one");
  }],
  [angelHouse, (category, size) => category === "other" && size === "Mug"],
  [enstone, wineSizes("125ml", "175ml", "Carafe")],
  [woodstock, wineSizes("175ml", "250ml", "500ml")],
  [whiteHart, (category, size) => category === "coffee" && (size === "Regular" || size === "Large")],
  [whiteHorse, (category, size) => (category === "soft-drink" && size === "Pouch") || (category === "other" && size === "Glass")],
  [ewhurst, (category, size) => {
    if (isSpirit(category)) return size === "25ml";
    if (category === "wine") return ["70ml", "125ml", "175ml", "250ml", "50cl bottle"].includes(size);
    return tapPint(category, size);
  }],
  [boteco, wineSizes("175ml", "250ml")],
  [littleMill, wineSizes("50ml", "175ml", "250ml", "20cl")],
  [karaoke, (category, size) => {
    if (isSpirit(category)) return size === "700ml bottle" || (category === "whisky" && size === "4.5L");
    if (category === "wine") return size === "125ml" || size === "175ml";
    return category === "soft-drink" && (size === "375ml" || size === "800ml");
  }],
  [rivoli, (category, size) => {
    if (isSpirit(category)) return size === "50ml";
    if (category === "wine") return ["70ml", "125ml", "150ml", "175ml", "375ml", "500ml", "750ml", "1500ml"].includes(size);
    return category === "soft-drink" && (size === "270ml" || size === "750ml");
  }],
]);

/** Keep measured drinks at these venues out of comparisons when extra terms apply. */
export function hasRestrictedMenuMeasure(
  venueId: string, url: string, category: unknown, size: unknown, drinkLabel: string,
): boolean {
  if (typeof size !== "string") return false;
  const menu = servingMenus.get(url);
  if (menu?.venue === venueId && hasPrintedMeasure(menu, category, size, drinkLabel)) return true;
  if (category === "wine" && sampleLists.get(venueId)?.wine?.includes(size)) return true;
  return restrictedMeasures.get(venueId)?.(category, size, drinkLabel) ?? false;
}
