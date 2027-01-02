import { cobblersBarMenu, cobblersCoffees, greenBarMenu } from "@/lib/irishMenuReadings";
import { crownMarnhullMenu, hasReviewedServing, norLoftMenu, princeWilliamMenu, sirHenrysMenu } from "@/lib/menuTerms";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";

type PrintedNames = {
  source: string;
  observedAt?: string;
  category: UkPriceBundleRow["category"];
  sizes: readonly string[];
  names: readonly string[];
};

// The original section establishes drink type for these house names and unusual spellings.
// Match the exact source, venue and serving so the exception cannot transfer to a different list.
const names = new Map<string, PrintedNames>([
  ["venue-uk-n823564051", {
    source: "https://www.whitehorseinnstaunton.com/menu?location=White+Horse+Inn&menu=desserts-sample-menu",
    observedAt: "2026-12-31T15:43:35.686Z", category: "coffee", sizes: ["Not stated"],
    names: ["Cortado - Espresso with Milk", "Floater Coffee with Cream", "Floater Coffee with Cream and an Alcoholic Shot"],
  }],
  ["venue-uk-n13845442142", {
    source: "https://www.corkandcoffee.co.uk/menus?location=North+Terrace&menu=drink-menu",
    observedAt: "2026-12-31T12:38:29.450Z", category: "coffee", sizes: ["Not stated"],
    names: ["Dirty Matcha Latte", "Iced Dirty Matcha Latte"],
  }],
  ["venue-uk-w276996792", {
    source: "https://fountainpub.co.uk/admin/resources/fountain-sunday-lunch-menu-6.pdf",
    observedAt: "2026-12-31T12:46:06.802Z", category: "coffee", sizes: ["Not stated"],
    names: ["Irish Coffee"],
  }],
  ["venue-uk-w251684718", {
    source: "https://theblueboar.co.uk/menu",
    observedAt: "2026-12-31T14:05:52.645Z", category: "coffee", sizes: ["Not stated"],
    names: [
      "Flavoured Coffee", "Irish Coffee",
      "Tia Maria Coffee", "Cointreau Coffee", "Baileys Coffee", "Kahlúa Coffee", "Brandy Coffee", "Disaronno Coffee",
    ],
  }],
  ["venue-uk-w857464200", {
    source: "https://theboundaryhousemethley.co.uk/wp-content/uploads/2026/09/Puddings_2026.docx.pdf",
    observedAt: "2026-12-31T12:42:12.963Z", category: "coffee", sizes: ["Not stated"],
    names: ["Liqueur coffee"],
  }],
  ["venue-uk-n624518337", {
    source: "https://www.percivalsrest.com/_files/ugd/995a14_98572b6d56bd4492b158ca9a00f33f4d.pdf",
    observedAt: "2026-12-31T12:36:37.380Z", category: "coffee", sizes: ["Not stated"],
    names: ["Cappaccino", "Irish Coffee", "Bailey’s Coffee", "Tia Maria Coffee", "Amaretto Coffee"],
  }],
  ["venue-uk-w518013387", {
    source: "https://www.gargunnockinn.co.uk/_files/ugd/ff43f0_401fde79f2c04554be71745da448c898.pdf",
    observedAt: "2026-12-31T12:38:15.665Z", category: "coffee", sizes: ["Not stated"],
    names: ["Black coffee / Americano", "Irish coffee", "Gaelic coffee"],
  }],
  ["venue-glw-19g4ua", {
    source: "https://thegateglasgow.com",
    observedAt: "2026-12-02T20:02:21.549Z", category: "alcohol-free", sizes: ["Not stated"],
    names: ["Nogroni"],
  }],
  ["venue-uk-n14022433849", {
    source: "https://www.midnightmargaritas.co.uk/menus",
    observedAt: "2026-12-27T12:45:50.678Z", category: "coffee", sizes: ["Not stated"],
    names: ["The Velvet Hex Latte", "The Moonlight Cappuccino", "The Midnight Mocha"],
  }],
  ["venue-uk-n304570615", {
    source: "https://www.thehighwayman.net/wp-content/uploads/2026/10/DESSERT_MENU_2026.pdf",
    observedAt: "2026-10-22", category: "coffee", sizes: ["Not stated"],
    names: ["Indian Mysore Coffee cafetiere", "Swiss Water Decaffeinated Coffee"],
  }],
  ["venue-uk-n3093157304", {
    source: "https://www.themontaguarmsbarnwell.co.uk/wp-content/uploads/2026/11/Montagu-Arms-Main-Menu.pdf",
    observedAt: "2026-09-29", category: "coffee", sizes: ["Not stated"],
    names: [
      "Liqueur Coffee, Irish, Jameson", "Liqueur Coffee, Baileys Latte",
      "Liqueur Coffee, Seville, Cointreau", "Liqueur Coffee, Calypso, Tia Maria",
      "Liqueur Coffee, Carajillo coffee, Courvoisier VS",
    ],
  }],
  ["venue-uk-n455593872", {
    source: "https://www.7stepspudsey.com/menu",
    observedAt: "2026-12-27T13:32:14.286Z", category: "coffee", sizes: ["Not stated"],
    names: ["Moccaccino"],
  }],
  ["venue-uk-n7141806002", {
    source: "https://havnportsmouth.com/menus/havn-coffee-drinks-menu.pdf",
    observedAt: "2026-08-21", category: "coffee", sizes: ["Not stated"],
    names: [
      "Espresso (mild)", "Espresso (strong)",
      "Macchiato (mild)", "Macchiato (strong)",
      "Americano (mild)", "Americano (strong)",
      "Latte (mild)", "Latte (strong)",
      "Cappuccino (mild)", "Cappuccino (strong)",
      "Flat White (mild)", "Flat White (strong)",
      "Mocha (mild)", "Mocha (strong)",
    ],
  }],
  ["venue-uk-n1122370186", {
    source: "https://chequerinn.com/drinks.html",
    category: "coffee", sizes: ["Not stated"],
    names: ["Lungo Barista"],
  }],
  ["venue-uk-w123982212", {
    source: crownMarnhullMenu,
    category: "coffee", sizes: ["Not stated"],
    names: ["Liqueur Floater Coffee"],
  }],
  ["venue-uk-n12699215396", {
    source: norLoftMenu,
    category: "coffee", sizes: ["Not stated"],
    names: [
      "Irish Coffee (Jameson Irish Whiskey)",
      "Scotch Coffee (Johnnie Walker Black Label)",
      "Caribbean Coffee (Kraken Rum)",
      "Calypso Coffee (Goslings Rum)",
    ],
  }],
  ["venue-uk-w617645074", {
    source: sirHenrysMenu,
    category: "coffee", sizes: ["Not stated"],
    names: [
      "Caffé Macchiato",
      "Floated Cream Coffee",
      "Irish Coffee (25ml Jameson’s, brown sugar)",
      "Calypso (25ml Tia Maria, brown sugar)",
      "Royal Coffee (25ml Baileys, brown sugar)",
      "Jamaican Coffee (25ml Dark Rum, brown sugar)",
      "Italian Coffee (25ml Disaronno, brown sugar)",
      "French Coffee (25ml Courvoisier, brown sugar)",
    ],
  }],
  ["venue-uk-n7046989586", {
    source: princeWilliamMenu,
    category: "coffee", sizes: ["Not stated"],
    names: [
      "Americano, Black",
      "Americano, With Milk",
    ],
  }],
  ["venue-3c9n8b", {
    source: "https://ballsbrothersminstercourt.co.uk/wp-content/uploads/Minster-Court-Drinks-Booklet-City-2026-2.pdf",
    category: "alcohol-free", sizes: ["Not stated"],
    names: ["Cos-NO-Politan"],
  }],
  ["venue-uk-w488084613", {
    source: "https://www.oldschoolhousestony.co.uk/our-menus",
    category: "coffee", sizes: ["Not stated"],
    names: ["Affogato"],
  }],
  ["venue-cam-1ljdrs7", {
    source: "https://www.thecornerhousepub.co/menus/drinks-menu.pdf",
    category: "coffee", sizes: ["Not stated"],
    names: ["Affogato"],
  }],
  ["venue-uk-n12349017101", {
    source: "https://thethinwhiteduke.london/bar-menu",
    category: "alcohol-free", sizes: ["Not stated"],
    names: ["Raicho"],
  }],
  ["venue-uk-n1711651527", {
    source: "https://benchbistrobar.co.uk/wp-content/uploads/2024/10/Drinks-menu-2024.pdf",
    category: "coffee", sizes: ["Not stated"],
    names: [
      "Boozy Coffee - Cherry & Vanilla Flat White",
      "Boozy Coffee - Gingerbread Flat White",
      "Boozy Coffee - Hazelnut Mocha",
      "Boozy Coffee - Irish Coffee",
      "Boozy Coffee - Peanut Butter Irish Coffee",
    ],
  }],
  ["venue-uk-n3979754020", {
    source: "https://www.wallop.me.uk/drinks-menu",
    category: "coffee", sizes: ["Not stated"],
    names: ["irish coffee"],
  }],
  ["venue-uk-n5842406751", {
    source: "https://www.one-20.co.uk/wp-content/uploads/2026/04/Table-Wine-List-2026-Website-2.pdf",
    category: "wine", sizes: ["Not stated"],
    names: [
      "‘ Belle Epoque Rose ’ 2012, by Perrier-Jouet 12%",
      "‘Alexandra’ Vintage Rose, by Laurent-Perrier 12.5%",
      "‘Amour’ 2005 , by Deutz 12.5%",
    ],
  }],
  ["venue-uk-w1534692609", {
    source: "https://angelinnpub.co.uk/wp-content/uploads/2026/09/Wine-List-September-2026.pdf",
    category: "wine", sizes: ["Not stated"],
    names: ["de Bernard Prosecco Extra Dry DOC (Italy)"],
  }],
  ["venue-uk-n678290897", {
    source: "https://theredlionrothwell.co.uk/menus?menu=drinks",
    category: "alcohol-free", sizes: ["Not stated"],
    names: ["Nojito"],
  }],
  ["venue-uk-w915475128", {
    source: "https://www.thebellkennett.co.uk/_files/ugd/3cbf82_17912893f21340f7acee522fa9e47f47.pdf",
    category: "coffee", sizes: ["Not stated"],
    names: ["Cappucchino"],
  }],
  ["venue-uk-n1392836247", {
    source: "https://www.thefivebellseastry.com/_files/ugd/4c9ec6_2f38ac99d0534f38b1f02b2c4d7cdb45.pdf",
    category: "coffee", sizes: ["Not stated"],
    names: ["Rombouts Coffee"],
  }],
  ["venue-uk-w110258865", {
    source: "https://www.angel-inn.co.uk/_files/ugd/6deb9e_ec6b222e356f43979637027bb14b1045.pdf",
    category: "coffee", sizes: ["Not stated"],
    names: ["Cappucuino"],
  }],
  ["venue-uk-n314849260", {
    source: "https://theswanseajack.com/menus/",
    category: "alcohol-free", sizes: ["Not stated"],
    names: ["Hawaiian Rum Punch Mocktail"],
  }],
  ["venue-uk-n14170132810", {
    source: "https://www.daisygreenfood.com/bondi/menu/",
    category: "coffee", sizes: ["Not stated"],
    names: ["Miso Caramel Mont Blanc", "Iced Apple Crumble Latte", "Apple Crumble Latte"],
  }],
  ["venue-uk-w305528110", {
    source: "https://www.theancientmarinerinn.co.uk/wp-content/uploads/sites/3/2026/12/The-Ancient-Mariner-Wine-List.pdf",
    category: "wine", sizes: ["175ml", "500ml Carafe", "Bottle"],
    names: ["\"Julia Florista\" Tinto, Vidigal, Lisboa, Portugal"],
  }],
  ["venue-uk-n771112360", {
    source: "https://www.thesheaf.co.uk/wp-content/uploads/2023/06/Price-List-June-2023.pdf",
    category: "coffee", sizes: ["Not stated"],
    names: ["Cappuchino"],
  }],
  ["venue-uk-n5002591274", {
    source: "https://www.brooklynbar.co.uk/wp-content/uploads/2022/11/EBG_B004-BROOKLYN-COCKTAIL-MENU-1-3-A3-6pp-MAY2022.pdf",
    category: "alcohol-free", sizes: ["Not stated"],
    names: ["Nojito"],
  }],
  ["venue-uk-w239371830", {
    source: "https://www.inncollectiongroup.com/wp-content/uploads/2026/04/LFI-The-Lindisfarne-Inn-Drinks-Spring-2026-WEB.pdf",
    category: "alcohol-free", sizes: ["Not stated"],
    names: ["Rum Punch (non alc)"],
  }],
  ["venue-uk-n5735120926", {
    source: "https://boraboracocktailbar.co.uk/wp-content/uploads/2023/06/Bora-Bora-Drinks-Menu.pdf",
    category: "alcohol-free", sizes: ["Not stated"],
    names: ["Superberry"],
  }],
  ["venue-uk-n476024936", {
    source: "https://thelivelounge.com/wp-content/uploads/2022/11/Drinks-Menu-2.0.pdf",
    category: "alcohol-free", sizes: ["Not stated"],
    names: ["Bavaria"],
  }],
  ["venue-uk-w1116079927", {
    source: "https://www.themagherainn.com/app/themes/themagherainn/content/media/maghera-drinks-menu.pdf?v=1795005728",
    category: "alcohol-free", sizes: ["Not stated"],
    names: ["Gordons Gin (No & Low)"],
  }],
  ["venue-uk-w616081584", {
    source: "https://www.angelandcrown.co.uk/wp-content/uploads/2026/07/Drink_Menu_Angel_and_Crown.pdf",
    category: "alcohol-free", sizes: ["Not stated"],
    names: ["Florida"],
  }],
  ["venue-uk-w136180209", {
    source: "https://www.foxatwillian.co.uk/media/xumdujrm/fox-drinks-menu-new-wine-btg-march-21st-2025.pdf",
    category: "coffee", sizes: ["Not stated"],
    names: ["French Liqueur Coffee", "Bailey’s Liqueur Coffee"],
  }],
  ["venue-uk-w1296824569", {
    source: "https://www.redlionthurgarton.co.uk/assets/docs/drinks.pdf",
    category: "alcohol-free", sizes: ["Not stated"],
    names: ["Cos’no’politan"],
  }],
  ["venue-uk-w204903790", {
    source: "https://thechequersmatchinggreen.co.uk/wp-content/uploads/2026/04/Drinks-List-April-2026.pdf",
    category: "coffee", sizes: ["Not stated"],
    names: ["STRONG FLAT WHITE"],
  }],
  ["venue-uk-w206549732", {
    source: "https://www.theembassyhotelhull.co.uk/_webedit/uploaded-files/All%20Files/Gingers%20%20menu%202026%20Jan.pdf",
    category: "coffee", sizes: ["Not stated"],
    names: ["Latte con Panna"],
  }],
  ["venue-uk-n2039979759", {
    source: "https://www.dogandduckemmbrook.co.uk/wp-content/uploads/2026/04/Drinks-Menu-2026-february-.pdf",
    category: "coffee", sizes: ["Not stated"],
    names: ["Espesso"],
  }],
  ["venue-uk-w98700378", {
    source: "https://theblackbulldewsbury.co.uk/wp-content/uploads/2019/10/Black-Bull-Wine-list.pdf",
    category: "wine", sizes: ["Not stated"],
    names: ["il Castelli Prosecco DOC"],
  }],
  ["venue-uk-n3357929212", {
    source: "https://www.theritzlondon.com/content/uploads/2024/12/The-Rivoli-Bar-January-Menu-2025.pdf",
    category: "coffee", sizes: ["Not stated"],
    names: ["Ritz Filter Coffee"],
  }],
  ["venue-flflsf", {
    source: "https://thewrestlershighgate.com/drinks/",
    category: "wine", sizes: ["125ml", "Bottle"],
    names: ["‘LIA’ PET-NAT ROSADO, NIVARIUS"],
  }],
  ["venue-uk-n34043297", {
    source: "https://backlanetavern.co.uk/menu/",
    category: "wine", sizes: ["Bottle"],
    names: ["‘Bordeaux blend’, Meerlust Rubicon – 2018 – Stellenbosch, South Africa"],
  }],
]);

const chesterCoffees = new Map<string, [slug: string, name: string, price: number]>([
  ["venue-uk-n314177166", ["the-square-bottle", "Lavazza Coffee", 1.89]],
  ["venue-uk-n344430488", ["the-old-harkers-arms", "Irish Coffee", 7.95]],
  ["venue-uk-n392690198", ["the-coach-house", "Speciality coffee", 4.1]],
  ["venue-uk-w278400324", ["architect-bar", "Cafetiere of Coffee", 4.25]],
]);

function servesReviewedWine(row: UkPriceBundleRow, label: string): boolean {
  if (row.category !== "wine" || (label !== "d’A Viognier" && label !== "d’A Malbec")) return false;
  const girton = row.venueId === "venue-uk-w159256015" && row.sourceUrl === "https://oldcrowngirton.com/menus/drinks-menu.pdf";
  const stony = row.venueId === "venue-uk-w488084613" && row.priceColumn === undefined &&
    row.sourceUrl === "https://www.oldschoolhousestony.co.uk/our-menus";
  if (!girton && !stony) return false;
  return row.menuOnly === true ? row.servingSize === "Bottle" : row.servingSize === "175ml" || row.servingSize === "250ml";
}

function isReviewedIrishCoffee(row: UkPriceBundleRow, label: string): boolean {
  if (row.category === "coffee" && label === row.drinkLabel && !row.assumedPint) {
    if (row.venueId === "venue-ie-w80567253" && row.publisher === "thechurch.ie") {
      return label === "Rose Machiatto" && row.priceGbp === 6.5 &&
        row.sourceUrl === "https://www.thechurch.ie/wp-content/uploads/2026/09/Full-Drinks-Menu-September-2026-V-2-1.pdf";
    }
    if (row.venueId === "venue-ie-w372124632" && row.publisher === "billybyrnes.com") {
      return ["Sweet Espresso", "Café Candy", "Viennese"].includes(label) && row.priceGbp === 3.5 &&
        row.sourceUrl === "https://www.billybyrnes.com/cafe/";
    }
    if (row.venueId === "venue-ie-n467744860" && row.publisher === "theoldstorehouse.ie") {
      return label === "Iced Latte Macchiato" && row.priceGbp === 4.5 && row.sourceUrl === "https://theoldstorehouse.ie/menus/";
    }
  }
  return false;
}

function isReviewedIrishName(row: UkPriceBundleRow, label: string): boolean {
  if (row.observedAt !== "2026-12-29" || row.menuOnly || row.priceColumn !== undefined) return false;
  if (isReviewedIrishCoffee(row, label)) return true;
  if (row.venueId === "venue-ie-n5073432440") {
    return row.publisher === "urbanbrewing.ie" && row.category === "alcohol-free" &&
      row.sourceUrl === "https://www.urbanbrewing.ie/non-alcoholic-drinks" &&
      ((label === "Piña-No-Lada" && row.priceGbp === 12.5) || (label === "Tequila Clean T" && row.priceGbp === 8));
  }
  if (row.venueId === "venue-ie-w1532670313") {
    return row.publisher === "bunkers.ie" && row.category === "coffee" && label === "Latté" &&
      row.priceGbp === 3.9 && row.sourceUrl === "https://bunkers.ie/menus/breakfast/";
  }
  if (row.venueId === "venue-ie-w231199022") {
    return row.publisher === "oneillsmerrionrow.ie" && row.category === "coffee" && label === "Iced Latte Macchiato" &&
      row.priceGbp === 4.5 && row.sourceUrl === "https://www.oneillsmerrionrow.ie/dinner-menu/";
  }
  if (row.venueId === "venue-ie-r14462907") {
    return row.publisher === "dohenyandnesbitts.ie" && row.category === "alcohol-free" && label === "Crodino" &&
      row.priceGbp === 9 && row.sourceUrl === "https://dohenyandnesbitts.ie/wp-content/uploads/Doheny-Nesbitt-A5-Drinks-Booklet-July-2026-Yellow-Pages.pdf";
  }
  return row.venueId === "venue-ie-n10926065352" && row.publisher === "www.clanardcourt.ie" &&
    row.sourceUrl === "https://www.clanardcourt.ie/wp-content/uploads/2026/10/Baileys-Bar-Drinks-Menu-2026.pdf" &&
    ((row.category === "cocktail" && label === "‘Athy Spirit’ Old Fashioned" && row.priceGbp === 13) ||
      (row.category === "alcohol-free" && label === "Gordons Zero Gin" && row.priceGbp === 5.8));
}

function isChesterCoffee(row: UkPriceBundleRow, label: string): boolean {
  if (row.publisher !== "Out In Chester" || row.category !== "coffee" || !row.menuOnly ||
      row.servingSize !== "Not stated" || row.priceColumn !== undefined) return false;
  const coffee = chesterCoffees.get(row.venueId);
  return !!coffee && row.sourceUrl === "https://outinchester.com/venues/" + coffee[0] &&
    label === coffee[1] && row.priceGbp === coffee[2];
}

function isReviewedDecemberCoffee(row: UkPriceBundleRow, label: string): boolean {
  if (row.category !== "coffee" || row.servingSize !== "Not stated" || row.assumedPint ||
      row.observedAt !== "2026-12-31" || label !== row.drinkLabel) return false;
  if (row.venueId === "venue-ie-n12178833840" && row.publisher === "greatsouthernkillarney.com") {
    return row.sourceUrl === "https://www.greatsouthernkillarney.com/wp-content/uploads/2026/08/GSK-Brownes-Cocktail-Book-Web-June-2026.pdf" &&
      (label === "Irish Coffee" || label === "Baileys Coffee") && row.priceGbp === 12;
  }
  if (row.venueId === "venue-ie-n5720905122" && row.publisher === "wyatthotel.com") {
    return row.sourceUrl === cobblersBarMenu && row.priceGbp === 9 && cobblersCoffees.includes(label);
  }
  if (row.venueId === "venue-ie-w383974974" && row.publisher === "lmulligangrocer.com") {
    return row.sourceUrl === "https://www.lmulligangrocer.com/menu.html" && label === "Irish Coffee" && row.priceGbp === 10.5;
  }
  if (row.venueId === "venue-ie-w466122827" && row.publisher === "thethatchedcottage.ie") {
    return row.sourceUrl === "https://thethatchedcottage.ie/wp-content/uploads/2026/09/Thatch-Menu-Final-17.5.26-V1.1.pdf" &&
      (label === "Jameson Irish Coffee" || label === "Baileys Coffee") && row.priceGbp === 9;
  }
  if (row.venueId === "venue-ie-w826248291" && row.publisher === "thegreen1918.ie") {
    if (row.sourceUrl === greenBarMenu) {
      return (label === "Baileys Latte" || label === "Irish Coffee") && row.priceGbp === 8;
    }
    return row.sourceUrl === "https://www.thegreen1918.ie/_files/ugd/365b05_5a4493a05700446c978386ec9577ba13.pdf" &&
      ((label === "Banana Bread Latte" && row.priceGbp === 5.5) || (label === "Iced White Chocolate Pistachio Latte" && row.priceGbp === 6.5));
  }
  return false;
}

export function hasReviewedMenuName(row: UkPriceBundleRow, label: string): boolean {
  if (row.lane === "listing-site") return isChesterCoffee(row, label);
  if (row.lane !== "site-harvest") return false;
  if (!row.servingSize) return isReviewedIrishName(row, label);
  if (servesReviewedWine(row, label)) return true;
  if (!row.menuOnly || row.priceColumn !== undefined) return false;
  if (isReviewedDecemberCoffee(row, label)) return true;
  if (row.venueId === "venue-uk-n2708759315" && row.publisher === "harbourhotels.co.uk" && label === row.drinkLabel) {
    if (row.category === "coffee" && row.servingSize === "Not stated" && row.priceGbp === 13) {
      return row.observedAt === "2026-12-31T23:48:16.574Z" &&
        row.sourceUrl === "https://www.harbourhotels.co.uk/media/2bdjzoeu/09k-guildford-tlbg-drinks-a5-may26-v2-web.pdf" &&
        (label === "Kahlúa Coffee" || label === "Irish Coffee" || label === "Baileys Coffee");
    }
    return row.category === "wine" && row.servingSize === "Bottle" && row.priceGbp === 85 &&
      row.observedAt === "2026-12-31T23:49:27.179Z" && label === "‘Max’ Bordeaux Blend, Miles Mossop" &&
      row.sourceUrl === "https://www.harbourhotels.co.uk/media/obufsxah/09l-guildford-tlbg-wine-a4-jul26-v1-web.pdf";
  }
  // The Doyen prints a single price under Mocktails. “Rum” is part of the drink name.
  if (row.venueId === "venue-uk-w155000474" && row.category === "alcohol-free" && label === row.drinkLabel) {
    return row.priceGbp === 6.95 && row.publisher === "thedoyenbelfast.com" && hasReviewedServing(row);
  }
  if (row.venueId === "venue-ie-n2688905835" && row.publisher === "thestrand.ie" &&
      row.sourceUrl === "https://thestrand.ie/food-menus-old/" && row.category === "coffee" &&
      row.observedAt === "2026-12-29" && row.priceGbp === 2.6 && row.servingSize === "Not stated") {
    return label === "Coffee (earlier menu)" && row.drinkLabel === label;
  }
  if (row.venueId === "venue-uk-n960932609" && label === row.drinkLabel && /^\p{Ll}/u.test(label)) {
    return hasReviewedServing(row);
  }
  // Y Talbot uses some lowercase names. The Runner prints Cold Latte as a complete coffee name.
  const printedName = row.venueId === "venue-uk-w979332633" ||
    (row.venueId === "venue-uk-w143471965" && label === "Cold Latte");
  if (printedName && row.servingSize === "Not stated" && label === row.drinkLabel) return hasReviewedServing(row);
  const item = names.get(row.venueId);
  return !!item && item.source === row.sourceUrl && item.category === row.category &&
    (item.observedAt === undefined || item.observedAt === row.observedAt) &&
    item.sizes.includes(row.servingSize) && item.names.includes(label);
}
