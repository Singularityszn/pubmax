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
const sampleLists = new Map<string, SampleList>([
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

export function venueMenuNote(venueId: string | undefined): string | null {
  if (venueId === "venue-uk-w442505198") return "Hasland Hops lists the same £5 price for a half and a full pint of Cruzecampo. Check the measure at the bar.";
  if (venueId === "venue-uk-w1116079927") return "The Maghera Inn lists Gordons in its No & Low section. Check the alcohol content and spirit measures at the bar.";
  if (venueId === "venue-uk-n6223341226") return "Reubens lists several prices without sizes. Check wine and spirit measures with the bar. A mixer costs £2 extra.";
  if (venueId === "venue-uk-w105789382") return "The Turf’s June 2026 wine list gives several prices without sizes. Check seasonal opening and availability before you go.";
  if (venueId === backLane) return "The Back Lane Tavern publishes a sample wine list. Check prices, carafe sizes and availability with the pub.";
  if (venueId === willian) return "The Fox listed liqueur coffees in March 2025 and limited stock of Minuty in August 2025. Ask what’s available today.";
  if (venueId === "venue-uk-w206549732") return "Gingers at the Embassy serves breakfast to the public Wednesday to Friday 9am to 2pm, Saturday 8.30am to 2pm and Sunday 8.30am to noon.";
  if (venueId === "venue-uk-w98700378") return "The Black Bull’s single prosecco price dates from October 2019. Check today’s price and measure with the pub.";
  if (venueId === "venue-uk-w96464949") return "This list includes prices from the Iron Duke’s January 2026 winter menu. Check seasonal availability with the pub.";
  if (venueId === "venue-uk-w925812283") return "The Wheel lists summer cocktails without exact dates. Check availability with the pub.";
  if (venueId === meatAndBarrel) return "Meat and Barrel’s November 2020 menu lists a Pimm’s jug and a £6 tasting paddle. The paddle includes three one-third pints. Check today’s prices with the pub.";
  if (venueId === "venue-uk-w1296824569") return "The Red Lion listed seasonal cocktails in August 2025. Check which are available today.";
  if (venueId === "venue-uk-n5735120926") return "Bora Bora’s July 2021 list includes the Superberry mocktail. Each jug price covers a whole jug. Check today’s menu with the bar.";
  if (venueId === "venue-uk-n476024936") return "The November 2022 menu advertised 30% off cocktails all day and two for one from 4.30pm. Friday ran from 2.30pm to 4.30pm instead. Other days ended at 10pm, except Thursday at midnight. Check today’s offers and prices.";
  if (venueId === "venue-uk-n14170132810") return "Bondi Green lists the Cordon Cut dessert wine at £9.80 without a serving size. Check what the price covers.";
  if (venueId === georgeStreet) {
    return "The July 2026 George Street menu advertises 50% off cocktails, including alcohol-free and sharing options. Prices are as printed. Check the discount with the bar.";
  }
  if (venueId) {
    const sample = sampleLists.get(venueId);
    if (sample) return sample.note;
  }
  if (venueId === "venue-uk-w849476803") return "These prices are from The Rostrevor Inn, home of Crawford’s Bar at 33–35 Bridge Street.";
  if (venueId === napoleons) return "Napoleons is for visitors aged 18 and over. Register at reception. Bring photo ID if you look under 25. Ask about entry charges.";
  if (venueId === johnnys) return "These prices are from July 2022. Johnny’s opens for events and private hire. Check opening times and ticket requirements before visiting.";
  if (venueId === noels) return "The July 2026 menu lists Madri and Pravha at £4 for a half pint. It gives no size for the £6.50 prices. Check the measure with Noel’s.";
  if (venueId === northLane) return "No 14 publishes a sample wine list. Its Wines of the Month panel does not name a month. Check today’s selection and prices with the restaurant.";
  if (venueId === cavells) return "Cavells serves these breakfast drinks from 9am to 11.30am Monday to Saturday and from 10am to noon on Sundays.";
  if (venueId === "venue-uk-w80119792") return "The wine list dates from May 2019 and the dessert menu from February 2024. Check today’s prices with The Waterside.";
  if (venueId === "venue-uk-n771112360") return "The Wheatsheaf dated its price list 17 October 2022. The wine columns do not specify glass sizes.";
  if (venueId === "venue-uk-w729328385") return "The Kings Arms lists wine prices without serving sizes. Check the measures with the pub.";
  if (venueId === angelHouse) return "The café prices are from the Angel House sample menu. It opens Wednesday to Saturday, 9am to 4pm.";
  if (venueId === enstone) return "The Crown Inn publishes a sample wine list. The 12.5% service charge is optional.";
  if (venueId === woodstock) return "The Crown publishes sample menus. Check prices and availability with the pub.";
  if (venueId === ewhurst) return "The drinks list includes a sample menu from October 2026 and older prices from May 2024. Local Ale changes. A 50ml spirit costs £4 extra.";
  if (venueId === whiteHart) return "The White Hart lists hot drinks and half pints of fruit juice on its breakfast menu.";
  if (venueId === whiteHorse) return "New London Light prices exclude the mixer. The children’s menu lists the Cawston Press pouches and glass of milk.";
  if (venueId === "venue-uk-w696102275") return "The Cat & Custard Pot adds an optional 12.5% service charge.";
  if (venueId === boteco) return "Boteco do Brasil in Glasgow adds a 10% service charge to the bill.";
  if (venueId === crucible) return "The Crucible is for over 18s. Non-members need a £5 guest pass per person per visit. Table hire costs extra.";
  if (venueId === "venue-uk-n806171946") return "Three Jolly Sailors adds an optional 12% service charge for tables of eight or more.";
  if (venueId === "venue-uk-w284422200") return "Bottled Coke costs 50p extra at Finnegan’s Inn. The mixer price is separate.";
  if (venueId === littleMill) return "The Little Mill Inn publishes a sample wine list. Check prices and availability with the pub.";
  if (venueId === "venue-uk-n14514322701") return "At Bar Dos, the 10% service charge is optional.";
  if (venueId === "venue-uk-n2612902271") return "At The Oxford Wine Cellar, the 10% service charge is optional.";
  if (venueId === "venue-uk-n6573433987") return "Bottle service at Casa del Fuego includes a draught mixer.";
  if (venueId === "venue-uk-w1348086035") return "This drinks menu is for The Snug at The Plough. Other rooms may have different prices.";
  if (venueId === karaoke) {
    return "K2 adds 12.5% service to all bills from 16 November to 31 December 2026. The usual 7.5% service charge is optional.";
  }
  if (venueId === rivoli) return "The Rivoli Bar has a £30 minimum spend per person. The January 2025 menu listed a £23 minimum. The 12.5% service charge is optional.";
  return null;
}

// These sources supply menu prices only. An optional service charge on its own does not restrict a regular price.
const menus = new Map([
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

export function menuOnlyVenue({ sourceUrl, drinkLabel, category, servingSize, observedAt }: Record<string, unknown>): string | undefined {
  if (sourceUrl === paddleMenu && drinkLabel === "Taster Paddle") return meatAndBarrel;
  // The December sample and the earlier readings share a URL.
  if (sourceUrl === "https://backlanetavern.co.uk/menu/" && observedAt === "2026-12-26T05:40:24.464Z") return backLane;
  if (sourceUrl === "https://www.foxatwillian.co.uk/media/5vibf50h/the-fox-drinks-menu.pdf" && drinkLabel === "Rose et Or Chateau Minuty") return willian;
  // Only the measured wines and priced bottles on this list have ordinary prices.
  if (sourceUrl === georgeStreetMenu && (category !== "wine" || servingSize === "Not stated")) return georgeStreet;
  if (sourceUrl === "https://chezburtonwaitingroom.com/wine-list/" &&
      typeof drinkLabel === "string" && sparklingWines.has(drinkLabel)) return waitingRoom;
  if (sourceUrl === leedsBar && typeof drinkLabel === "string" && ciderAndShandy.has(drinkLabel)) return napoleons;
  if (sourceUrl === "https://www.idealcollection.co.uk/app/uploads/2019/01/WH-Drinks-List-2.pdf" &&
      typeof drinkLabel === "string" && (drinkLabel === "Glass of Milk" || drinkLabel.startsWith("Cawston Press ") ||
      drinkLabel.startsWith("New London Light 0% "))) return whiteHorse;
  return typeof sourceUrl === "string" ? menus.get(sourceUrl) : undefined;
}

function isSpirit(category: unknown): boolean {
  return category === "gin" || category === "rum" || category === "vodka" || category === "whisky";
}

/** These menus print prices in columns but omit some or all measures. */
export function hasRestrictedMenuColumn(venueId: string, url: string, category: unknown, column: unknown): boolean {
  if (venueId === enstone) return category === "wine" && (column === 2 || column === 3);
  if (column !== 1 && column !== 2) return false;
  const columns = sampleLists.get(venueId)?.columns;
  if (columns === "espresso") return category === "coffee";
  if (columns === "draught") return category === "beer" || category === "other";
  if (venueId === angelHouse) return category === "coffee";
  return venueId === woodstock && url === woodstockDrinks && isSpirit(category);
}

/** Keep measured drinks at these venues out of comparisons when extra terms apply. */
export function hasRestrictedMenuMeasure(venueId: string, category: unknown, size: unknown): boolean {
  if (typeof size !== "string") return false;
  if (venueId === meatAndBarrel) return category === "beer" && size === "3 x 1/3 pint";
  if (venueId === nibley && category === "gin") return size === "25ml" || size === "50ml";
  if (venueId === brooklyn) return size === "70cl" &&
    (category === "vodka" || category === "rum" || category === "whisky" || category === "other");
  if (venueId === lindisfarne && category === "other") return size === "Spritz" || size === "50ml";
  if (venueId === waitingRoom) return category === "wine" && size === "200ml";
  if (venueId === backLane) return category === "wine" && ["125ml", "175ml", "Carafe"].includes(size);
  if (venueId === willian) return category === "wine" && size === "125ml";
  if (venueId === vineyard) return category === "shot" && size === "Tray of 5 shots";
  if (venueId === manchester) return (category === "beer" || category === "other") && size === "Pint";
  if (venueId === deluca) return (isSpirit(category) && size === "Bottle") ||
    (category === "cocktail" && (size === "Serves 6" || size === "Serves 8"));
  if (venueId === notsa) return category === "cocktail" && size === "Each";
  if (venueId === craswall && size === "Pint") return category === "beer" || category === "other";
  if (category === "wine" && sampleLists.get(venueId)?.wine?.includes(size)) return true;
  if (venueId === napoleons) return category === "other" && size === "Pint";
  if (venueId === northLane) return category === "wine" && ["125ml", "175ml", "200ml"].includes(size);
  if (venueId === noels) {
    if (category === "wine") return ["50ml", "125ml", "175ml", "250ml", "375ml bottle", "500ml bottle"].includes(size);
    return (category === "vodka" || category === "whisky") && (size === "25ml" || size === "50ml");
  }
  if (venueId === johnnys) {
    if (category === "wine") return ["125ml", "175ml", "250ml"].includes(size);
    if (category === "other") return size === "Pint" || size === "4 Pint Jug";
    if (category === "soft-drink") return size === "330ml bottle";
    if (category === "shot") return size === "Bomb";
    return category === "beer" && size === "Pint";
  }
  if (venueId === cavells) {
    if (category === "coffee") return size === "small" || size === "2oz";
    return (category === "soft-drink" && size === "small") || (category === "other" && size === "for one");
  }
  if (venueId === angelHouse) return category === "other" && size === "Mug";
  if (venueId === enstone) return category === "wine" && ["125ml", "175ml", "Carafe"].includes(size);
  if (venueId === woodstock) return category === "wine" && ["175ml", "250ml", "500ml"].includes(size);
  if (venueId === whiteHart) return category === "coffee" && (size === "Regular" || size === "Large");
  if (venueId === whiteHorse) return (category === "soft-drink" && size === "Pouch") || (category === "other" && size === "Glass");
  if (venueId === ewhurst) {
    if (isSpirit(category)) return size === "25ml";
    if (category === "wine") return ["70ml", "125ml", "175ml", "250ml", "50cl bottle"].includes(size);
    return (category === "beer" || category === "other") && size === "Pint";
  }
  if (venueId === boteco) return category === "wine" && (size === "175ml" || size === "250ml");
  if (venueId === littleMill) return category === "wine" && ["50ml", "175ml", "250ml", "20cl"].includes(size);
  const spirit = isSpirit(category);
  if (venueId === karaoke) {
    if (spirit) return size === "700ml bottle" || (category === "whisky" && size === "4.5L");
    if (category === "wine") return size === "125ml" || size === "175ml";
    return category === "soft-drink" && (size === "375ml" || size === "800ml");
  }
  if (venueId !== rivoli) return false;
  if (spirit) return size === "50ml";
  if (category === "wine") return ["70ml", "125ml", "150ml", "175ml", "375ml", "500ml", "750ml", "1500ml"].includes(size);
  return category === "soft-drink" && (size === "270ml" || size === "750ml");
}
