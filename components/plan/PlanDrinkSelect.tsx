import { categoryLabel, DRINK_CATEGORIES, type DrinkCategory } from "@/lib/drinks";
import { selectedPlanBeer, type PlanDrink } from "@/lib/planDrinkServing";

export default function PlanDrinkSelect({ drink, onChange }: {
  drink: PlanDrink;
  onChange: (edit: PlanDrink) => void;
}) {
  const beer = selectedPlanBeer(drink);
  const category = drink.drinkCategory === "alcohol-free" || (drink.zeroProof && drink.drinkCategory !== "soft-drink")
    ? "zero-proof" : drink.drinkCategory ?? "any";
  return <label htmlFor="plan-context-zero-proof">Drinks
    <select id="plan-context-zero-proof" aria-describedby="plan-route-status" value={beer ? "named" : category}
      onChange={(event) => {
        const choice = event.target.value;
        onChange({
          zeroProof: choice === "zero-proof",
          drinkServing: null,
          ...(beer ? { beerId: null } : {}),
          drinkCategory: choice === "any" || choice === "zero-proof" ? null : choice as DrinkCategory,
        });
      }}>
      {beer ? <option value="named">{beer.label}</option> : null}
      <option value="any">Any drinks</option>
      <option value="zero-proof">Alcohol-free</option>
      {DRINK_CATEGORIES.filter((item) => item !== "alcohol-free")
        .map((item) => <option key={item} value={item}>{categoryLabel(item)}</option>)}
    </select>
  </label>;
}
