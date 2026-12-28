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

export function venueMenuNote(venueId: string | undefined): string | null {
  if (venueId === "venue-uk-w849476803") return "These prices are from The Rostrevor Inn, home of Crawford’s Bar at 33–35 Bridge Street.";
  if (venueId === napoleons) return "Napoleons is for visitors aged 18 and over. Register at reception. Bring photo ID if you look under 25. Ask about entry charges.";
  if (venueId === johnnys) return "These prices are from July 2022. Johnny’s opens for events and private hire. Check opening times and ticket requirements before visiting.";
  if (venueId === noels) return "These restaurant bar prices are from July 2026. Check availability with Noel’s.";
  if (venueId === northLane) return "No 14 publishes a sample wine list. Check prices and availability with the restaurant.";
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
  if (venueId === rivoli) return "The Rivoli Bar has a £30 minimum spend per person. The 12.5% service charge is optional.";
  return null;
}

// These sources supply menu prices only. An optional service charge on its own does not restrict a regular price.
const menus = new Map([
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

export function menuOnlyVenue(sourceUrl: unknown, drinkLabel: unknown): string | undefined {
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
  if (venueId === angelHouse) return category === "coffee";
  return venueId === woodstock && url === woodstockDrinks && isSpirit(category);
}

/** Keep measured drinks at these venues out of comparisons when extra terms apply. */
export function hasRestrictedMenuMeasure(venueId: string, category: unknown, size: unknown): boolean {
  if (typeof size !== "string") return false;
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
