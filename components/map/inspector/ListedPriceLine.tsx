import type { ListedPriceInput } from "@/lib/priceTier";

export default function ListedPriceLine({ listed, className }: { listed: ListedPriceInput; className?: string }) {
  const drink = listed.drinkLabel?.trim();
  const serving = listed.servingSize?.trim();
  return drink || serving ? <small className={className}>{[drink, serving].filter(Boolean).join(" · ")}</small> : null;
}
