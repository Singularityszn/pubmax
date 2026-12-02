import { HOW_WE_ESTIMATE_HREF } from "@/lib/priceTier";

export default function EstimateLegend() {
  return (
    <small data-estimate-legend="">
      <a className="priceSourceLink" href={HOW_WE_ESTIMATE_HREF}>How prices work</a>
    </small>
  );
}
