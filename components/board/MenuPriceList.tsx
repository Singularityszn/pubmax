import "./menuPriceList.css";
import type { MenuPrice } from "@/lib/menuCheck";
import { drinkMeasureName } from "@/lib/drinkMeasure";
import { formatGbp } from "@/lib/formatGbp";

export default function MenuPriceList({ prices }: { prices: readonly MenuPrice[] }) {
  return <ul className="menuCheckPrices" aria-label="Menu prices">
    {prices.map((line, index) => <li key={index}>
      <span>{line.name}<small>{line.measure === "other" && !line.measureLabel ? "Size not shown" : drinkMeasureName(line.measure, line.measureLabel)}</small></span>
      <strong>{formatGbp(line.pricePence / 100)}</strong>
    </li>)}
  </ul>;
}
