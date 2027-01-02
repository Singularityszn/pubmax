import { isBudgetChoiceId, type BudgetChoiceId } from "@/lib/budgetChoice";
import { nearDrink, type NearDrinkId } from "@/lib/nearDrinks";

export type NearDrinkFilters = {
  chip: NearDrinkId;
  budget: BudgetChoiceId;
  minutes: 10 | 15;
};

export function encodeDrinkFilters({ chip, budget, minutes }: NearDrinkFilters): string {
  return `${chip}:${budget}:${minutes}`;
}

export function decodeDrinkFilters(raw: string | null): NearDrinkFilters | null {
  if (!raw || raw.length > 40) return null;
  const [id, budget, minutes, extra] = raw.split(":");
  const chip = nearDrink(id)?.id;
  if (!chip || extra !== undefined || !isBudgetChoiceId(budget)) return null;
  if (minutes !== "10" && minutes !== "15") return null;
  return { chip, budget, minutes: minutes === "10" ? 10 : 15 };
}
