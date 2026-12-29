"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { buildMapRecoveryModel, MAP_RECOVERY_RADIUS_KM } from "@/lib/mapRecovery";
import { savedAreaSlugs } from "@/lib/savedAreaSlugs";
import type { PhoneMapVenueListInput } from "@/lib/mapPhoneVenueList";
import type { Venue } from "@/lib/venues";
import { createUkBaseLoader, type UkBaseLoader } from "@/lib/ukBasePubs";
import UkMapRecoveryRows, { type UkRecovery } from "./UkMapRecoveryRows";
import { Button } from "@/components/ui/button";
import "./mapRecovery.css";

type Recovery = {
  uk?: UkRecovery;
  venues: Venue[];
  input: PhoneMapVenueListInput;
  center: [number, number];
  centerLabel: string;
  ready: boolean;
  initialShardReady: boolean;
  nearbyLoading: boolean;
  openingLocationPromptActive: boolean;
  pending: boolean;
  failed: boolean;
  onSelect: (id: string) => void;
  onRetry: () => void;
  onRetryMap: () => void;
};

const RecoveryContext = createContext<(Recovery & { ukLoader: UkBaseLoader }) | null>(null);

export function MapRecoveryProvider({ value, children }: { value: Recovery; children?: ReactNode }) {
  const [ukLoader] = useState(() => createUkBaseLoader());
  return <RecoveryContext.Provider value={{ ...value, ukLoader }}>{children}</RecoveryContext.Provider>;
}

export function useMapRecovery(): boolean {
  return useContext(RecoveryContext) !== null;
}

export function MapRecoveryPanel() {
  const recovery = useContext(RecoveryContext);
  const [hasSavedArea, setHasSavedArea] = useState(false);
  useEffect(() => {
    void savedAreaSlugs().then((slugs) => setHasSavedArea(Boolean(slugs?.length))).catch(() => {});
  }, []);
  if (!recovery) return null;
  return (
    <aside className="mapRecoveryPanel" aria-label="Prices while the map loads">
      <strong>Map still loading</strong>
      <MapRecoveryRows retry={false} />
      <div className="mapRecoveryActions">
        {recoveryFailed(recovery) ? <Button type="button" variant="secondary" onClick={recovery.onRetry}>Retry prices</Button> : null}
        <Button type="button" variant="secondary" onClick={recovery.onRetryMap}>Retry map</Button>
        {hasSavedArea ? <Button asChild variant="secondary"><a href="/offline.html?areas=1">View saved pubs</a></Button> : null}
      </div>
    </aside>
  );
}

function recoveryFailed(recovery: Recovery): boolean {
  return recovery.failed || recovery.input[5] === "degraded";
}

export function MapRecoveryRows({ retry = true }: { retry?: boolean }) {
  const recovery = useContext(RecoveryContext);
  const ready = Boolean(recovery?.ready && recovery.initialShardReady && !recovery.nearbyLoading && !recovery.openingLocationPromptActive);
  const model = useMemo(() => {
    if (!recovery || !ready) return null;
    const input: PhoneMapVenueListInput = [...recovery.input];
    input[0] = recovery.venues;
    return buildMapRecoveryModel(input, recovery.center);
  }, [ready, recovery]);
  if (!recovery) return null;
  const rows = model?.rows.filter((row) => row.priceEvidence) ?? [];
  if (recovery.uk && !rows.length) {
    return <UkMapRecoveryRows key={recovery.center.join(",")} uk={recovery.uk} center={recovery.center}
      label={recovery.centerLabel} loader={recovery.ukLoader} failedCanvas={retry} />;
  }
  const priceStatus = recovery.input[5];
  const failed = recoveryFailed(recovery);
  const partial = priceStatus === "partial";
  const waiting = !ready || recovery.pending || priceStatus === "loading" || (priceStatus === "idle" && recovery.input[3] !== null);
  const empty = failed ? "Some prices could not load." : partial ? "Some prices may be missing." : waiting
    ? "No prices loaded here yet." : "No prices in the loaded area.";
  return (
    <section className="mapRecoveryRows" aria-label="Nearby prices" data-no-prices={rows.length || failed || partial ? undefined : ""}>
      <p>Prices within {MAP_RECOVERY_RADIUS_KM} km of {recovery.centerLabel}.</p>
      {rows.length ? (
        <ul className="mapFallbackVenues">
          {rows.map((row) => (
            <li key={row.id}>
              <button type="button" className="mapFallbackVenue" onClick={() => recovery.onSelect(row.id)}>
                <span className="mapFallbackVenueName">{row.name}</span>
                <span className="mapFallbackVenueMeta">{row.priceEvidence!.priceLabel}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : <p role="status">{empty}</p>}
      {rows.length && (failed || partial) ? <p>{failed ? "Some prices could not load." : "Some prices may be missing."}</p> : null}
      {failed && retry ? <button type="button" className="mapFallbackRetry" onClick={recovery.onRetry}>Retry prices</button> : null}
    </section>
  );
}
