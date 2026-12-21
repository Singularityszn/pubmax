import "server-only";
import { createHash } from "node:crypto";

/** The guide title-cases some menu labels. Match the displayed serving and price as well. */
export function pubDrinkAnchor(drink: string, serving: string | null, price: string): string {
  const key = JSON.stringify([drink.trim().toLowerCase(), serving?.trim().toLowerCase(), price]);
  return "drink-" + createHash("sha256").update(key).digest("hex").slice(0, 16);
}
