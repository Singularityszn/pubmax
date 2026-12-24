"use client";

// The Pint Passport: one stamp at a time, and a gallery of every pub visited. Both read the Been
// list the server allowed this reader, so a pub, a day or a city that no record holds never shows.

import { ChevronLeft, ChevronRight, LayoutGrid, ListOrdered, Map as MapIcon, Stamp } from "lucide-react";
import Link from "next/link";
import type { Route } from "next";
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";

import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { buildCrawlMapHref } from "@/lib/crawlUrl";
import { stampPlace, stampPlaces, stampPubName } from "@/lib/passportStamps";
import { PASSPORT_COPY, passportDayLabel, type BeenVenue } from "@/lib/profilePassport";
import { readableVenueAddress } from "@/lib/venueDisplay";
import { venueMapUrl } from "@/lib/venueMapUrl";
import { warmVenueDetail } from "@/lib/warmVenueDetail";

import { StampArt, useStampVenue } from "./PassportStampArt";
import "./passportStamps.css";

const STAMP_HASH = "#passport-been";
const ALL_HASH = "#passport-visits";
/** A link from another page to the whole passport, such as a finished night's recap, opens the stamps. */
const ARRIVAL_HASHES = [STAMP_HASH, ALL_HASH, "#passport"];

/** The stamps arrive after the browser's own jump to a linked hash. */
export function isPassportArrival(): boolean {
  return ARRIVAL_HASHES.includes(window.location.hash);
}
/** The crawl map takes at most seven stops. */
const MAP_STOPS = 7;
const GALLERY_PAGE = 24;
const SWIPE_PX = 32;

type View = "stamp" | "all";

/** Another section's hash leaves the view alone, so the page does not move under that jump. */
function viewForHash(hash: string, held: View): View {
  if (hash === ALL_HASH) return "all";
  return hash === STAMP_HASH || hash === "" ? "stamp" : held;
}

function dayText(venue: BeenVenue): string {
  return venue.lastDate ? passportDayLabel(venue.lastDate) : PASSPORT_COPY.undated;
}

function pubCount(count: number): string {
  return `${count} ${count === 1 ? "pub" : "pubs"}`;
}

/** One map holds one city, so the link opens the newest pub's city. */
function mapDoor(venues: readonly BeenVenue[]): { href: Route; label: string } {
  const newest = venues[0]!;
  const place = stampPlace(newest.venueId)?.code;
  const ids = place
    ? venues.filter((venue) => stampPlace(venue.venueId)?.code === place).slice(0, MAP_STOPS).map((venue) => venue.venueId)
    : [newest.venueId];
  const crawl = buildCrawlMapHref(ids);
  const all = ids.length === venues.length && (crawl !== null || ids.length === 1);
  return {
    href: crawl ?? venueMapUrl(newest.venueId),
    label: all ? PASSPORT_COPY.showOnMap : PASSPORT_COPY.showLatestOnMap,
  };
}

/** The street under the photo, when the pub's record has one. */
function streetOf(address: string | undefined, name: string): string {
  const parts = readableVenueAddress(address ?? "").split(", ").filter(Boolean);
  return parts.find((part) => part.toLowerCase() !== name.toLowerCase()) ?? "";
}

function StampPaper({ visit, index, total, move }: {
  visit: BeenVenue;
  index: number;
  total: number;
  move: "earlier" | "later" | null;
}) {
  const slot = useRef<HTMLDivElement>(null);
  const venue = useStampVenue(slot, visit.venueId);
  const place = stampPlace(visit.venueId);
  const number = String(index + 1).padStart(2, "0");
  const street = streetOf(venue?.address, venue?.name ?? visit.venueName);
  return (
    <div ref={slot} className="passportPaper" data-move={move ?? undefined}>
      <div className="passportPaperSerial" aria-hidden="true">
        <span>{place?.code ?? "UK"}</span>
        <span>{number} / {String(total).padStart(2, "0")}</span>
      </div>
      <div className="passportPrint">
        <StampArt visit={visit} venue={venue} sizes="(max-width: 640px) 60vw, 280px" />
        <span className="passportPrintStreet">{street}</span>
      </div>
      <div className="passportInk" aria-hidden="true">
        <strong>Visited</strong>
        <span>{dayText(visit)}</span>
        {place ? <strong>{place.name}</strong> : null}
      </div>
      <p className="passportPaperCode" aria-hidden="true">
        {["PUBMAXX", place?.name.toUpperCase(), number].filter(Boolean).join(" << ")} {"<<<<<<<"}
      </p>
    </div>
  );
}

function StampView({ venues, index, isOwner, onMove }: {
  venues: readonly BeenVenue[];
  index: number;
  isOwner: boolean;
  onMove: (index: number) => void;
}) {
  const visit = venues[index]!;
  const name = stampPubName(visit);
  const total = venues.length;
  const start = useRef<{ x: number; y: number } | null>(null);
  const [move, setMove] = useState<"earlier" | "later" | null>(null);
  const nextId = venues[index + 1]?.venueId;

  // A stamp turned to is ready before the swipe, once the reader has started to turn them.
  useEffect(() => {
    if (move && nextId) void warmVenueDetail(nextId);
  }, [move, nextId]);

  function go(to: number) {
    if (to < 0 || to >= total || to === index) return;
    setMove(to < index ? "earlier" : "later");
    onMove(to);
  }

  function onKeyDown(event: KeyboardEvent) {
    const to = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: total - 1 }[event.key];
    if (to === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    go(to);
  }

  function onPointerUp(event: PointerEvent) {
    const from = start.current;
    start.current = null;
    if (!from) return;
    const dx = event.clientX - from.x;
    if (Math.abs(dx) > SWIPE_PX && Math.abs(dx) > Math.abs(event.clientY - from.y) * 1.2) go(dx < 0 ? index + 1 : index - 1);
  }

  const stampLabel = `Stamp ${index + 1} of ${total}`;
  return (
    <>
      <h3 className="passportStampName">{name}</h3>
      <div
        id="passport-stamp"
        className="passportStage"
        role="group"
        aria-label={total > 1 ? `${stampLabel}. Use the arrow keys to change pub.` : stampLabel}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0) return;
          start.current = { x: event.clientX, y: event.clientY };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerUp={onPointerUp}
        onPointerCancel={() => { start.current = null; }}
      >
        <StampPaper key={visit.venueId} visit={visit} index={index} total={total} move={move} />
      </div>
      <p className="passportBookLine">
        {visit.lastDate ? `Last visit ${dayText(visit)}` : PASSPORT_COPY.undated}
        {isOwner ? ` · ${visit.sources.map((source) => PASSPORT_COPY.sourceLabel[source]).join(", ")}` : null}
      </p>
      <p className="sr-only" role="status">{move ? `${name}. ${stampLabel}.` : ""}</p>
      <div className="passportBookFoot">
        {total > 1 ? (
          <IconButton type="button" aria-label="Previous pub" aria-disabled={index === 0} onClick={() => go(index - 1)}>
            <ChevronLeft size={20} aria-hidden="true" />
          </IconButton>
        ) : null}
        <Button asChild variant="inverse" className="passportBookMap">
          <Link<string> prefetch={false} href={venueMapUrl(visit.venueId)}>
            <MapIcon size={20} aria-hidden="true" />{PASSPORT_COPY.showOnMap}
          </Link>
        </Button>
        {total > 1 ? (
          <IconButton type="button" aria-label="Next pub" aria-disabled={index === total - 1} onClick={() => go(index + 1)}>
            <ChevronRight size={20} aria-hidden="true" />
          </IconButton>
        ) : null}
      </div>
    </>
  );
}

function VisitCard({ visit, current, onPick }: { visit: BeenVenue; current: boolean; onPick: (event: MouseEvent) => void }) {
  const slot = useRef<HTMLDivElement>(null);
  const venue = useStampVenue(slot, visit.venueId);
  return (
    <li>
      <a href={STAMP_HASH} className="passportVisit" aria-current={current ? "true" : undefined} onClick={onPick}>
        <div ref={slot}>
          <StampArt visit={visit} venue={venue} sizes="(max-width: 640px) 45vw, 220px" />
        </div>
        <span className="passportVisitName">{stampPubName(visit)}</span>
        <span className="passportVisitDay">{dayText(visit)}</span>
      </a>
    </li>
  );
}

function VisitsView({ venues, index, onPick, onRank }: {
  venues: readonly BeenVenue[];
  index: number;
  onPick: (index: number, event: MouseEvent) => void;
  onRank?: () => void;
}) {
  const [limit, setLimit] = useState(() => Math.max(GALLERY_PAGE, index + 1));
  const map = mapDoor(venues);
  return (
    <>
      <ul className="passportVisits">
        {venues.slice(0, limit).map((visit, at) => (
          <VisitCard key={visit.venueId} visit={visit} current={at === index} onPick={(event) => onPick(at, event)} />
        ))}
      </ul>
      {limit < venues.length ? (
        <Button type="button" variant="secondary" onClick={() => setLimit(limit + GALLERY_PAGE)}>Show more pubs</Button>
      ) : null}
      <div className="passportBookDoors">
        {onRank ? (
          <Button type="button" variant="inverse" size="large" onClick={onRank}>
            <ListOrdered size={20} aria-hidden="true" />{PASSPORT_COPY.rankDoor}
          </Button>
        ) : null}
        <Button asChild variant="secondary" size="large">
          <Link<string> prefetch={false} href={map.href}><MapIcon size={20} aria-hidden="true" />{map.label}</Link>
        </Button>
      </div>
    </>
  );
}

export default function PassportBook({ venues, isOwner, onRank }: {
  /** At least one visit, newest first. */
  venues: readonly BeenVenue[];
  isOwner: boolean;
  /** Set only while the owner's ranking is on the page. */
  onRank?: () => void;
}): React.JSX.Element {
  const [view, setView] = useState<View>(() => viewForHash(window.location.hash, "stamp"));
  const [selected, setSelected] = useState("");
  const book = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const shownView = useRef<View | null>(null);
  const index = Math.max(0, venues.findIndex((venue) => venue.venueId === selected));

  useEffect(() => {
    const follow = () => setView((held) => viewForHash(window.location.hash, held));
    window.addEventListener("hashchange", follow);
    window.addEventListener("popstate", follow);
    return () => {
      window.removeEventListener("hashchange", follow);
      window.removeEventListener("popstate", follow);
    };
  }, []);

  useEffect(() => {
    const before = shownView.current;
    shownView.current = view;
    if (before === view) return;
    if (before === null && !isPassportArrival()) return;
    const target = view === "stamp" && before === "all" ? document.getElementById("passport-stamp") : title.current;
    target?.focus({ preventScroll: true });
    book.current?.scrollIntoView({ block: "start" });
  }, [view]);

  // The browser's own jump to a hash would take the focus back after the view moves it.
  function turnTo(next: View, event: MouseEvent) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    window.history.pushState(null, "", next === "all" ? ALL_HASH : STAMP_HASH);
    setView(next);
  }

  const places = stampPlaces(venues.map((venue) => venue.venueId));
  const count = pubCount(venues.length);
  const all = view === "all";
  return (
    <div ref={book} id={all ? "passport-visits" : undefined} className="passportBook">
      <div className="passportBookHead">
        <div>
          <h2 id="passport-been-title" ref={title} tabIndex={-1} className={all ? "passportStampName" : "passportBookTitle"}>
            {all ? PASSPORT_COPY.visitedTitle : PASSPORT_COPY.bookTitle}
          </h2>
          <p className="passportBookLine">
            {all ? `${count}${places ? ` in ${places}` : ""}` : `${places ? `${places} · ` : ""}${count} visited`}
          </p>
        </div>
        <Button asChild variant="secondary">
          <a href={all ? STAMP_HASH : ALL_HASH} onClick={(event) => turnTo(all ? "stamp" : "all", event)}>
            {all ? <Stamp size={16} aria-hidden="true" /> : <LayoutGrid size={16} aria-hidden="true" />}
            {all ? PASSPORT_COPY.backToStamp : PASSPORT_COPY.allVisits}
          </a>
        </Button>
      </div>
      {all ? (
        <VisitsView
          venues={venues}
          index={index}
          onPick={(at, event) => { setSelected(venues[at]!.venueId); turnTo("stamp", event); }}
          onRank={onRank}
        />
      ) : (
        <StampView venues={venues} index={index} isOwner={isOwner} onMove={(at) => setSelected(venues[at]!.venueId)} />
      )}
    </div>
  );
}
