"use client";

import type { AskWorkSpot } from "@/lib/ask/types";

import "./palWorkSpotDetails.css";

export default function PalWorkSpotDetails({ workSpot }: { workSpot: AskWorkSpot }) {
  return (
    <section className="palChatWorkSpot" aria-label="Work spot details">
      <p className="palChatWorkSpotKind">{workSpot.kindLabel}</p>
      <ul className="palChatWorkSpotFacts">
        {typeof workSpot.walkMinutes === "number" ? <li>{workSpot.walkMinutes} min walk</li> : null}
        {workSpot.amenityLines.map((line) => <li key={line}>{line}</li>)}
        {workSpot.verifiedWorkAccess.length > 0
          ? workSpot.verifiedWorkAccess.map((fact) => <li key={fact.statement}>{fact.statement}</li>)
          : <li>Work access terms and costs not stated</li>}
        <li>{workSpot.hoursFresh ? workSpot.hoursCaption : "Hours unknown"}</li>
      </ul>
      {workSpot.hoursFresh && workSpot.hoursRaw ? (
        <details className="palChatWorkSpotHours">
          <summary>Full hours</summary>
          <p>{workSpot.hoursRaw}</p>
        </details>
      ) : null}
      <div className="palChatWorkSpotActions">
        <a href={workSpot.finderHref} target="_blank" rel="noopener noreferrer">Work Finder</a>
        <a href={workSpot.directionsHref} target="_blank" rel="noopener noreferrer">Walking directions</a>
      </div>
    </section>
  );
}
