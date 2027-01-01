"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";

import { useViewerSession } from "@/components/auth/useViewerSession";
import PalPrint from "@/components/pal/PalPrint";
import PalYearShare from "@/components/pal/PalYearShare";
import { YEAR_DOOR_ID, useYearDoor } from "@/components/pal/useYearDoor";
import { Button } from "@/components/ui/button";
import YearGlass from "@/components/year/YearGlass";
import YearIntro from "@/components/year/YearIntro";
import { useYearRecords } from "@/components/year/useYearRecords";
import { palYearLines } from "@/lib/palYear";
import { prefersReducedMotion } from "@/lib/reducedMotion";
import { YEAR_SHARE_PARTS, yearShareFrom, yearShareLines, yearShareOffer } from "@/lib/yearInPints";
import "./palYear.css";

// The Year in Pints on /pal. The intro opens the story (components/year/
// YearStory.tsx). Under it the person's own Pal reads the year back, one fact
// a line (lib/palYear.ts), beside the glass of days. It is free forever and
// never a score. "Share my year" (PalYearShare.tsx) sends only the lines the
// person ticks. /year-in-pints lands here (useYearDoor.ts): once the year has
// loaded, the page settles on this section and keyboard focus moves to its
// heading.

const loadStory = () => import("@/components/year/YearStory");
const YearStory = dynamic(loadStory, { ssr: false });

export default function PalYear({ print, readsAccount }: {
  /** The stamp of the Pal that reads the year back. Somebody with no Pal has none, and reads plain lines. */
  print?: readonly boolean[];
  /** The owner lets their Pal read their diary and drops (palTasteAllowed). */
  readsAccount: boolean;
}) {
  const [near, setNear] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [sharing, setSharing] = useState(false);
  const { read, retry } = useYearRecords({ near, readsAccount, storyOpen: playing });
  const { signedOut, unresolved } = useViewerSession();
  const door = useYearDoor();
  const arrived = useRef(false);
  const toShare = useRef(false);
  const sectionRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const playRef = useRef<HTMLButtonElement>(null);
  const shareRef = useRef<HTMLButtonElement>(null);
  const loaded = read !== null;

  useEffect(() => {
    const section = sectionRef.current;
    if (!loaded || !section) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      setNear(true);
      // Fetched ahead, so the tap opens the story and never waits. The tap retries a failed fetch.
      void loadStory().catch(() => {});
      observer.disconnect();
    }, { rootMargin: "400px" });
    observer.observe(section);
    return () => observer.disconnect();
  }, [loaded]);

  useEffect(() => {
    const section = sectionRef.current;
    if (!loaded || !door || !section || arrived.current) return;
    arrived.current = true;
    section.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
    headingRef.current?.focus({ preventScroll: true });
    // The ink edge that marks the arrival (palYear.css) plays once.
    section.dataset.arrived = "";
  }, [loaded, door]);

  const close = useCallback(() => setPlaying(false), []);
  const returnFocus = useCallback(() => {
    if (!toShare.current) return playRef.current;
    toShare.current = false;
    shareRef.current?.scrollIntoView({ block: "center" });
    return shareRef.current;
  }, []);

  if (!read) return null;
  const share = print ? null : yearShareFrom(read.facts, new Set(YEAR_SHARE_PARTS), read.today, read.names);
  const lines = print ? palYearLines(read.facts, read.names) : share ? yearShareLines(share, read.names) : [];
  const canShare = yearShareOffer(read.facts, read.names).length > 0;
  return (
    <section ref={sectionRef} id={YEAR_DOOR_ID} className="palYear" aria-labelledby="pal-year-title" data-testid="pal-year">
      <YearIntro read={read} titleId="pal-year-title" titleRef={headingRef} playRef={playRef} onPlay={() => setPlaying(true)} />
      <div className="palYearHead">
        {print ? (
          <span className="palYearStamp" aria-hidden="true">
            <PalPrint print={print} />
          </span>
        ) : null}
        <h3>Your numbers</h3>
      </div>
      <div className="palYearBody">
        <YearGlass year={read.facts.year} through={read.journey.through} nights={read.facts.nightsKept} />
        <div className="palYearRead">
          {lines.length > 0 ? (
            <ol className="palYearLines">
              {lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ol>
          ) : (
            <p className="palYearEmpty">No nights out yet.</p>
          )}
          {read.missing ? (
            <div className="palYearNote" role="status">
              Some records didn&apos;t load, so these counts may be low.{" "}
              <Button type="button" variant="ghost" size="sm" onClick={retry}>Try again</Button>
            </div>
          ) : null}
          <p className="palYearNote">
            {unresolved
              ? "Only you see it until you share it."
              : signedOut
              ? "Counted from this device. Sign in to add your diary and prices. Only you see it until you share it."
              : readsAccount
              ? "Counted from this device, your diary and your prices. Only you see it until you share it."
              : "Personal picks are off, so your diary and prices aren't counted. Only you see it until you share it."}
          </p>
          <PalYearShare facts={read.facts} names={read.names} today={read.today} open={sharing} onOpenChange={setSharing} openerRef={shareRef} />
        </div>
      </div>
      {playing ? (
        <YearStory
          read={read}
          onClose={close}
          onShare={canShare ? () => { toShare.current = true; setSharing(true); setPlaying(false); } : undefined}
          returnFocus={returnFocus}
        />
      ) : null}
    </section>
  );
}
