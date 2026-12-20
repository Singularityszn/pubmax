import RouteThumbnail from "@/components/crawls/RouteThumbnail";
import CuratedWalkOpeningFrame from "./CuratedWalkOpeningFrame";
import type { CuratedWalk, MapRouteStop } from "@/lib/curatedWalk";
import { venueDirectionsUrl } from "@/lib/venueJourney";
import "./curatedWalkOpening.css";

function CuratedWalkStart({ stop }: { stop: MapRouteStop }) {
  const directions = venueDirectionsUrl({ lat: stop.latitude, lng: stop.longitude }, null, { mode: "walking" });
  return (
    <p className="curatedWalkStart">
      <strong>Start at {stop.name}</strong>
      <a href={directions}>Directions to {stop.name}</a>
    </p>
  );
}

export default function CuratedWalkOpening({ name, walk }: { name: string; walk: CuratedWalk }) {
  const first = walk.stops[0];
  if (!first) return null;
  const points = walk.stops.map(({ longitude, latitude }): [number, number] => [longitude, latitude]);
  return (
    <CuratedWalkOpeningFrame>
      <div className="curatedWalkOpeningContent">
        <h2>{name}</h2>
        <RouteThumbnail
          className="curatedWalkPreview"
          points={points}
          linePoints={walk.path}
          numberSize="compact"
          stopNumbers={points.map((_, index) => index + 1)}
          label={`${name}, ${points.length} numbered stops`}
        />
        <CuratedWalkStart stop={first} />
        <details>
          <summary>All {points.length} stops</summary>
          <ol>{walk.stops.map((stop) => <li key={stop.id}>{stop.name}</li>)}</ol>
        </details>
        <p className="curatedWalkCredit">Walking line © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a></p>
      </div>
    </CuratedWalkOpeningFrame>
  );
}
