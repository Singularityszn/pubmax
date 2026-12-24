import type { CoffeePilotDrink } from "@/lib/coffeePilot";

/** The coffee a link chose at its selected cafe: `coffee=matcha-latte`. */
export const COFFEE_CHOICE_PARAM = "coffee";

export function coffeeChoiceSlug(drink: CoffeePilotDrink): string {
  return drink.replaceAll(" ", "-");
}
