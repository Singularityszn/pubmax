/** Keep the printed amount and show any terms that affect a visit. */
const littleMill = "venue-uk-w670306544";
const boteco = "venue-uk-n1591177495";
const crucible = "venue-uk-n6286763837";
const karaoke = "venue-uk-n2689449566";
const rivoli = "venue-uk-n3357929212";

export function venueMenuNote(venueId: string | undefined): string | null {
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

export function menuOnlyVenue(sourceUrl: unknown): string | undefined {
  return typeof sourceUrl === "string" ? menus.get(sourceUrl) : undefined;
}

/** Keep measured drinks at these venues out of comparisons when extra terms apply. */
export function hasRestrictedMenuMeasure(venueId: string, category: unknown, size: unknown): boolean {
  if (typeof size !== "string") return false;
  if (venueId === boteco) return category === "wine" && (size === "175ml" || size === "250ml");
  if (venueId === littleMill) return category === "wine" && ["50ml", "175ml", "250ml", "20cl"].includes(size);
  const spirit = category === "gin" || category === "rum" || category === "vodka" || category === "whisky";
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
