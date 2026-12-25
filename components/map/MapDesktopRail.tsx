import "./mapDesktopRail.css";
import AreaNewsRail from "@/components/desktop/AreaNewsRail";
import DesktopRail from "@/components/desktop/DesktopRail";


// Desktop map right-rail (D3.1). Composes the shared DesktopRail host with the
// map's Area-news slot. Mounted only at >=1024, with the venue drawer closed and
// the first-visit strip gone (PubMap gates all three); the top-right positioning
// lives in mapDesktopRail.css. `area` is the Night Area slug under the current
// map view, or null when unknown, and AreaNewsRail then renders nothing, so an
// empty rail is simply an invisible, empty stack.
export default function MapDesktopRail({ area }: { area: string | null }) {
  return (
    <DesktopRail
      className="mapRail"
      ariaLabel="Area news"
      areaNews={<AreaNewsRail area={area} />}
    />
  );
}
