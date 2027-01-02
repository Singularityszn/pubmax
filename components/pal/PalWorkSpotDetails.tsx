import type { AskWorkSpot } from "@/lib/ask/types";

import "./palWorkSpotDetails.css";

export default function PalWorkSpotDetails({ workSpot, cafeSearch }: { workSpot: AskWorkSpot; cafeSearch?: boolean }) {
  const showHours = workSpot.hoursFresh && workSpot.openNow !== "unknown";
  return (
    <section className="palChatWorkSpot" aria-label={cafeSearch ? "Café details" : "Work spot details"}>
      {!cafeSearch && <p className="palChatWorkSpotKind">{workSpot.kindLabel}</p>}
      <ul className={cafeSearch ? "palChatWorkSpotFacts palChatWorkSpotFacts--plain" : "palChatWorkSpotFacts"}>
        {typeof workSpot.walkMinutes === "number" ? <li>{workSpot.walkMinutes} min walk</li> : null}
        {!cafeSearch && <>
          {workSpot.amenityLines.map((line) => <li key={line}>{line}</li>)}
          {workSpot.verifiedWorkAccess.length > 0
            ? workSpot.verifiedWorkAccess.map((fact) => <li key={fact.statement}>{fact.statement}</li>)
            : <li>Work costs not known</li>}
        </>}
        {(!cafeSearch || showHours) && <li>{workSpot.hoursFresh ? workSpot.hoursCaption : "Hours unknown"}</li>}
      </ul>
      {workSpot.hoursFresh && workSpot.hoursRaw ? (
        <details className="palChatWorkSpotHours">
          <summary>Full hours</summary>
          <p>{workSpot.hoursRaw}</p>
        </details>
      ) : null}
      <div className="palChatWorkSpotActions">
        {!cafeSearch && <a href={workSpot.finderHref} target="_blank" rel="noopener noreferrer">More places to work</a>}
        <a href={workSpot.directionsHref} target="_blank" rel="noopener noreferrer">Walking directions</a>
      </div>
    </section>
  );
}
