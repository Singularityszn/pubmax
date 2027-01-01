import PixelMascot from "@/components/brand/PixelMascot";
import MapDoorLink from "@/components/nav/MapDoorLink";
import { buttonVariants } from "@/components/ui/buttonVariants";

import "./firstActionsRow.css";

export default function FirstActionsRow() {
  return (
    <section className="firstActionsRow" aria-labelledby="first-actions-title">
      <PixelMascot pose="hello" size={64} />
      <h2 id="first-actions-title">How much was your pint?</h2>
      <MapDoorLink className={buttonVariants({ shape: "pill" })} data-primary-action="" door="/map?log=1">
        Log a price
      </MapDoorLink>
    </section>
  );
}
