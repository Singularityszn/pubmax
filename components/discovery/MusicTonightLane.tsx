"use client";

// W4 Music vertical UI. Consumes /api/whats-on?kind=music with honest
// thin-coverage copy when the spine is sparse (CityMCP + chain listings).

import type { Route } from "next";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Music2 } from "lucide-react";

import { trackEvent } from "@/lib/analytics";
import {
  isValidWhatsOnRow,
  MUSIC_LANE_MAX_CARDS,
  musicLaneRows,
  type WhatsOnRow,
} from "@/lib/whatsOn";
import { preferredCityMapHref } from "@/lib/cityPreference";
import { loadSurfaceJson } from "@/lib/surfaceDataCache";
import { TONIGHT_CACHED_LISTINGS_LINE } from "@/lib/tonightOutListings";
import { SourceCredit } from "@/components/out/SourceCredit";

import "./dealsTonightLane.css";

export type MusicTonightLaneProps = {
  /** When provided, render from these already-loaded rows (music families are
   *  filtered out here) and skip the self-fetch, so a host that already loaded the
   *  spine (Tonight) never fires a duplicate request. Omitted on Discover. */
  rows?: WhatsOnRow[];
  cachedRows?: ReadonlySet<WhatsOnRow>;
};

/** Below this count we label coverage as thin rather than implying a full guide. */
const THIN_COVERAGE_MAX = 4;

export default function MusicTonightLane({ rows: providedRows, cachedRows }: MusicTonightLaneProps = {}) {
  const provided = providedRows !== undefined;
  const [fetchedRows, setFetchedRows] = useState<WhatsOnRow[]>([]);

  useEffect(() => {
    if (provided) return; // reuse mode: the host already loaded the spine.
    const controller = new AbortController();
    void loadSurfaceJson<{ rows?: unknown }>(
      `/api/whats-on?kind=music&window=tonight&limit=${MUSIC_LANE_MAX_CARDS}`,
      {
        signal: controller.signal,
        validate: (body) => Array.isArray(body?.rows),
      },
      (body) => {
        // An explicit predicate: `filter` passes the index as the second
        // argument, which isValidWhatsOnRow reads as the clock.
        setFetchedRows(musicLaneRows(
          (Array.isArray(body.rows) ? body.rows : []).filter((row) => isValidWhatsOnRow(row)),
        ));
      },
    );
    return () => controller.abort();
  }, [provided]);

  const rows = provided ? musicLaneRows(providedRows) : fetchedRows;

  if (rows.length === 0) return null;

  const thin = rows.length <= THIN_COVERAGE_MAX;

  return (
    <section className="dealsTonight" aria-labelledby="music-tonight-title" data-coverage={thin ? "thin" : "ok"}>
      <div className="dealsTonightHead">
        <h2 id="music-tonight-title">
          <Music2 size={16} aria-hidden="true" />
          <span>Live music tonight</span>
        </h2>
      </div>
      <p className="dealsTonightLead">
        {thin
          ? `${rows.length} listing${rows.length === 1 ? "" : "s"}. Not a full gig guide.`
          : "Times and line-ups can change."}
      </p>
      <ul className="dealsTonightList">
        {rows.map((row) => {
          const mapHref: Route = row.venueId
            ? `/map?sel=${encodeURIComponent(row.venueId)}`
            : preferredCityMapHref();
          return (
            <li key={row.id}>
              <Link<string> prefetch={false}
                href={mapHref}
                className="dealsTonightCard"
                onClick={() => trackEvent("lane_card_tap")}
              >
                <strong>{row.title}</strong>
                {cachedRows?.has(row) ? <span className="dealsTonightDetail">{TONIGHT_CACHED_LISTINGS_LINE}</span> : null}
                <span className="dealsTonightPlace">{row.placeName}</span>
                {row.detail ? <span className="dealsTonightDetail">{row.detail}</span> : null}
              </Link>
              <SourceCredit source={row.source} />
            </li>
          );
        })}
      </ul>
      <Link prefetch={false}
        className="dealsTonightMap"
        href="/map?src=whats-on-music"
        onClick={() => trackEvent("whats_on_filter")}
      >
        Open live music on the map
      </Link>
    </section>
  );
}
