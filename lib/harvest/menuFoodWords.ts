import { hasFoodWords as hasSharedFoodWords } from "@/lib/nonDrinkMenuItem.mjs";

// A dessert word is food unless a drink word other than coffee follows it:
// "Gin brownie" and "Affogato espresso" are food, "Chocolate Brownie Stout" is a drink.
const DESSERT_WORD = /\b(?:cakes?|brownies?|ice cream|sorbet|cheesecake|affogato|crumble|shortbread|tiramisu|semifreddo|ganache)\b/gi;
const FOOD_DESCRIPTION = /\b(?:peppercorn sauce|whisk(?:y|ey) sauce|battered|marinated olives|pitted olives|dry roasted peanuts|maple roasted squash|mature cheddar|carved ham|bbq sauce|gravy|charcuterie board|padron peppers|mini pies|crispy smashed potatoes|chorizo|scotch eggs?|bangers (?:and|&) mash|mashed potatoes|sausage rolls?|bar snacks?|smoked anchovies)\b/i;

/** Menu food words. `drinkCategory` reads the drink a name states, or null when it states none. */
export function hasMenuFoodWords(text: string, drinkCategory: (name: string) => string | null): boolean {
  return hasSharedFoodWords(text.replace(/\bapple pie moonshine\b/gi, "")) || FOOD_DESCRIPTION.test(text)
    || [...text.matchAll(DESSERT_WORD)].some((match) => {
      const drink = drinkCategory(text.slice((match.index ?? 0) + match[0].length).split(/[£\n|…]/)[0] ?? "");
      return !drink || drink === "coffee";
    });
}
