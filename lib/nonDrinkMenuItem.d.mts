import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";

export function isNonDrinkBundleRow(row: UkPriceBundleRow): boolean;
export function isNonDrinkMenuItem(label: unknown): boolean;
export function hasFoodWords(text: string): boolean;

export function isCocktailRecipe(label: unknown): boolean;
