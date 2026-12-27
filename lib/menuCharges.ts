/** A listed amount stays as printed. Both bars have additional terms at the venue. */
const karaoke = "venue-uk-n2689449566";
const rivoli = "venue-uk-n3357929212";

export function menuChargeNote(venueId: string | undefined): string | null {
  if (venueId === karaoke) {
    return "K2 adds 12.5% service to all bills from 16 November to 31 December 2026. The usual 7.5% service charge is optional.";
  }
  if (venueId === rivoli) return "The Rivoli Bar has a £30 minimum spend per person. The 12.5% service charge is optional.";
  return null;
}

const menus = new Map([
  ["https://k2karaoke.com/wp-content/uploads/2025/11/k2karaoke-2511-drinks-web.pdf", karaoke],
  ["https://k2karaoke.com/wp-content/uploads/2025/08/k2-karaoke-2508-drinks.pdf", karaoke],
  ["https://www.theritzlondon.com/secret-garden-and-rivoli-bar-wine-and-spirits-menu", rivoli],
  ["https://www.theritzlondon.com/secret-garden-and-rivoli-bar-cocktail-and-food-menu", rivoli],
  ["https://www.theritzlondon.com/content/uploads/2024/12/The-Rivoli-Bar-January-Menu-2025.pdf", rivoli],
  ["https://www.theritzlondon.com/content/uploads/2026/06/The-Rivoli-Bar-Secret-Garden-Menu-Drinks.pdf", rivoli],
]);

export function menuWithCharges(sourceUrl: unknown): string | undefined {
  return typeof sourceUrl === "string" ? menus.get(sourceUrl) : undefined;
}

/** Only extend the serving list for the measures printed on these six menus. */
export function hasChargeMenuMeasure(venueId: string, category: unknown, size: unknown): boolean {
  if (typeof size !== "string") return false;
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
