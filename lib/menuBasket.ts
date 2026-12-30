import { z } from "zod";
import { menuServingLabel } from "@/lib/menuServingLabel";
import { drinkMenuKey } from "@/lib/drinkMenuIdentity";
import { isDemoDrinkProvenance, menuDrinkName, type Drink } from "@/lib/drinks";
import type { FoodItem } from "@/lib/food";
import { firstHttp } from "@/lib/httpUrl";

const menuBasketItemSchema = z.object({
  id: z.string().trim().min(1), venueId: z.string().trim().min(1),
  name: z.string().trim().min(1), kind: z.enum(["food", "drink"]),
  serving: z.string().trim().min(1).nullable(),
  unitPence: z.number().int().nonnegative().max(100_000_000).nullable(),
  evidence: z.object({
    source: z.string().trim().min(1), licence: z.string().trim().min(1),
    url: z.url().refine((url) => /^https?:\/\//.test(url)).nullable(),
    observedAt: z.iso.datetime({ offset: true }).nullable(),
  }).strict(),
}).strict();

function pennies(gbp: number): number | null {
  const amount = Math.round(gbp * 100);
  return Number.isFinite(gbp) && amount >= 0 && amount <= 100_000_000 && Math.abs(gbp * 100 - amount) < 0.000001 ? amount : null;
}

function observedInstant(value: string | null): string | null {
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  // Preserve the recorded date. Normalisation supplies no new observation.
  return new Date(value).toISOString();
}

/** Only menu records already supplied by the venue read. No fetches and no synthetic menu rows. */
export function menuBasketItems(venueId: string, food: readonly FoodItem[], drinks: readonly Drink[]) {
  const rows = [
    ...food.filter((item) => item.provenance.source !== "seed" && !item.provenance.source.toLowerCase().includes("demo")).map((item) => ({
      venueId, id: `food:${item.id}`, name: item.name, kind: "food" as const, serving: null,
      unitPence: pennies(item.priceGbp), evidence: {
        source: item.provenance.source, licence: item.provenance.licence, url: firstHttp(item.source) || null,
        observedAt: observedInstant(item.provenance.observedAt),
      },
    })),
    ...drinks.filter((item) => !isDemoDrinkProvenance(item.provenance)).map((item) => ({
      venueId, id: `drink:${drinkMenuKey(item)}`, name: menuDrinkName(item), kind: "drink" as const,
      serving: item.provenance.lane === "drink-price-update" || item.provenance.lane === "dataset"
        ? menuServingLabel(item.category, item.servingSize?.trim() || null, item.name, item.provenance.source, "basket", item.provenance.assumedPint, venueId)
        : item.servingSize?.trim() || null,
      unitPence: pennies(item.priceGbp), evidence: {
        source: item.provenance.source, licence: item.provenance.licence, url: firstHttp(item.provenance.sourceUrl) || null,
        observedAt: observedInstant(item.provenance.observedAt),
      },
    })),
  ];
  return rows.flatMap((row) => {
    const parsed = menuBasketItemSchema.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
}

/** Null when any chosen item has no price or no whole quantity. Menus do not state fees, tax or deposits. */
export function menuBasketSubtotalPence(items: ReturnType<typeof menuBasketItems>, quantities: Readonly<Record<string, number>>): number | null {
  const chosen = items.filter((item) => (quantities[item.id] ?? 0) !== 0);
  let total = 0;
  for (const item of chosen) {
    const quantity = quantities[item.id] ?? 0;
    if (item.unitPence === null || !Number.isInteger(quantity) || quantity < 1 || quantity > 100) return null;
    total += item.unitPence * quantity;
  }
  return chosen.length ? total : null;
}
