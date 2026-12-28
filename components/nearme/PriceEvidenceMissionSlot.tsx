"use client";

import { useState } from "react";

import VenuePriceSubmit from "@/components/map/VenuePriceSubmit";
import type { CommunityPricesState } from "@/components/map/useCommunityPrices";
import { trackEvent } from "@/lib/analytics";
import type { MissionSurface } from "@/lib/analyticsEvents";
import type { PriceEvidenceMission } from "@/lib/priceEvidenceMissions";
import { missionAnalyticsProps, missionHeading } from "@/lib/priceEvidenceMissions";

import "./priceEvidenceMission.css";

export type PriceEvidenceMissionSlotProps = {
  mission: PriceEvidenceMission;
  answered?: boolean;
  venueName: string;
  surface: MissionSurface;
  communityPrices: CommunityPricesState;
  replaceEstimate: boolean;
  onDismiss: (mission: PriceEvidenceMission) => void;
  /** The logged price answers the ask, so the slot leaves rather than repeating it. */
  onFulfilled?: (mission: PriceEvidenceMission) => void;
  /** Map already mounts the composer; Near opens it on tap. */
  embedComposer?: boolean;
};

export default function PriceEvidenceMissionSlot({
  mission,
  answered = false,
  venueName,
  surface,
  communityPrices,
  replaceEstimate,
  onDismiss,
  onFulfilled,
  embedComposer = false,
}: PriceEvidenceMissionSlotProps) {
  const [opened, setOpened] = useState(embedComposer);
  const heading = missionHeading({
    reason: mission.reason,
    venueName,
    drinkCategory: mission.drinkCategory,
  });
  const headingId = `pemHeading-${mission.venueId}`;

  function open(): void {
    setOpened(true);
    trackEvent("mission_opened", missionAnalyticsProps(surface, mission));
  }

  return (
    <section className="pemSlot" aria-labelledby={headingId} data-surface={surface}>
      <div className="pemHead">
        <h3 id={headingId} className="pemHeading">
          {answered ? venueName : heading}
        </h3>
        <div className="pemActions">
          {!opened ? (
            <button type="button" className="pemOpen" onClick={open}>
              Log it
            </button>
          ) : null}
          <button
            type="button"
            className="pemSkip"
            onClick={() => onDismiss(mission)}
          >
            {answered ? "Done" : "Not now"}
          </button>
        </div>
      </div>
      {opened ? (
        <VenuePriceSubmit
          venueId={mission.venueId}
          venueName={venueName}
          communityPrices={communityPrices}
          replaceEstimate={replaceEstimate}
          mission={{
            reason: mission.reason,
            drinkCategory: mission.drinkCategory,
            surface,
          }}
          onLogged={(venueId) => {
            if (venueId !== mission.venueId) return;
            onFulfilled?.(mission);
          }}
        />
      ) : null}
    </section>
  );
}
