"use client";

import type { Route } from "next";
import Link from "next/link";
import { ChevronRight } from "lucide-react";

import PubRow from "@/components/pubs/PubRow";
import { RowList } from "@/components/ui/row-list";
import { profilePath } from "@/lib/appLink";
import { ICON_SIZE } from "@/lib/iconScale";
import { passportDayLabel } from "@/lib/profilePassport";

import PairedFaces from "./PairedFaces";
import { usePassportRead, type PassportBeenRead, type PassportOverlapRead } from "./PassportData";

import "./pubCompare.css";

const SHOWN = 5;

function CompareDoor({ handle, viewerHandle }: { handle: string; viewerHandle: string }) {
  const read = usePassportRead<PassportOverlapRead>("overlap", handle);
  if (read.status === "refused") return null;
  const count = read.body?.been?.both.length;
  const href = `${profilePath(handle)}/compare` as Route;
  return (
    <Link<string> className="compareDoor" prefetch={false} href={href}>
      <PairedFaces viewer={viewerHandle} mate={handle} />
      <span className="compareDoorWords">
        <strong>Compare your pubs</strong>
        <span>{typeof count === "number" ? `${count} ${count === 1 ? "pub" : "pubs"} in common` : "Your list next to theirs"}</span>
      </span>
      <ChevronRight size={ICON_SIZE.control} aria-hidden="true" />
    </Link>
  );
}

/** The pubs this person shares, and the way to compare them with yours. */
export default function MatePubs({ handle, displayName, viewerHandle, mates }: {
  handle: string;
  displayName: string;
  viewerHandle: string;
  mates: boolean;
}) {
  const read = usePassportRead<PassportBeenRead>("been", handle);
  const venues = read.body?.venues ?? [];
  if (!mates && !venues.length) return null;
  return (
    <section className="matePubs" aria-label={`${displayName}'s pubs`}>
      {mates && viewerHandle ? <CompareDoor handle={handle} viewerHandle={viewerHandle} /> : null}
      {venues.length ? (
        <>
          <div className="matePubsHead">
            <h2>{displayName}&rsquo;s pubs</h2>
            {venues.length > SHOWN ? <a href="#passport-been">See all {venues.length}</a> : null}
          </div>
          <RowList label={`${displayName}'s latest pubs`}>
            {venues.slice(0, SHOWN).map((venue) => (
              <PubRow
                key={venue.venueId}
                venueId={venue.venueId}
                name={venue.venueName || "A pub"}
                href={`/pubs/${encodeURIComponent(venue.venueId)}` as Route}
                line={venue.lastDate ? passportDayLabel(venue.lastDate) : undefined}
              />
            ))}
          </RowList>
        </>
      ) : null}
    </section>
  );
}
