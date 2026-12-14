import { useEffect, useState } from "react";
import type { Station } from "@/lib/stationPageStations";

export function useMapSearchStations({ cityId, includeLocalResults, panelEnabled, query }: {
  cityId: string;
  includeLocalResults: boolean;
  panelEnabled: boolean;
  query: string;
}) {
  const [stations, setStations] = useState<readonly Station[]>();
  const [failedQuery, setFailedQuery] = useState("");
  const loading = cityId === "london" && includeLocalResults && panelEnabled &&
    !!query.trim() && !stations && failedQuery !== query;

  useEffect(() => {
    if (!loading) return;
    let cancelled = false;
    void import("@/lib/stationPageStations").then(
      (index) => { if (!cancelled) setStations(index.stations); },
      () => { if (!cancelled) setFailedQuery(query); },
    );
    return () => { cancelled = true; };
  }, [loading, query]);

  return { stations, loading };
}
