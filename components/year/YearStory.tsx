"use client";

import { ICON_SIZE } from "@/lib/iconScale";
import { ArrowLeft, ArrowRight, Info, RotateCcw, Share2, X } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import StoryDialog from "@/components/social/StoryDialog";
import YearMonths from "@/components/year/YearMonths";
import YearRing from "@/components/year/YearRing";
import type { YearRead } from "@/components/year/useYearRecords";
import { MONTHS } from "@/lib/palYear";
import { prefersReducedMotion } from "@/lib/reducedMotion";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import { yearChapters, type YearChapter, type YearDay } from "@/lib/yearJourney";

import "./yearStory.css";

// The Year in Pints, told in up to five chapters over the turning ring. A
// chapter with nothing to say is left out, so a thin year is a short story.
// Every figure is a record the person made (lib/yearJourney.ts). A drink is
// "logged", because a log is all the app can know.

const NEXT_LABEL: Record<YearChapter, string> = {
  opening: "Start again", pubs: "Pubs visited", drinks: "Drinks logged", months: "Month by month", timeline: "Day by day",
};
const UNNAMED = "A pub from a crawl";

function plural(count: number, one: string): string {
  return `${count.toLocaleString("en-GB")} ${one}${count === 1 ? "" : "s"}`;
}

/** Counts up to `value` once. The heading's label carries the final figure. */
function CountUp({ value }: { value: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node || prefersReducedMotion()) return;
    const start = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const progress = Math.min(1, (now - start) / 900);
      node.textContent = Math.round(value * (1 - Math.pow(1 - progress, 3))).toLocaleString("en-GB");
      if (progress < 1) frame = requestAnimationFrame(tick);
    });
    return () => { cancelAnimationFrame(frame); node.textContent = value.toLocaleString("en-GB"); };
  }, [value]);
  return <span ref={ref}>{value.toLocaleString("en-GB")}</span>;
}

/** The months flick past, then the year lands. */
function YearTicker({ year, through }: { year: number; through: number }) {
  const [at, setAt] = useState(0);
  const landed = at >= through;
  useEffect(() => {
    if (landed) return;
    const timer = window.setTimeout(() => setAt(prefersReducedMotion() ? through : at + 1), prefersReducedMotion() ? 0 : 1400 / through);
    return () => window.clearTimeout(timer);
  }, [at, landed, through]);
  return <span aria-hidden="true" data-landed={landed || undefined}>{landed ? year : MONTHS[at]?.slice(0, 3)}</span>;
}

function Row({ name, detail, tag, end }: { name: string; detail?: string; tag?: string; end: string }) {
  return (
    <li className="yearRow">
      <span><b>{name}</b>{detail ? <small>{detail}</small> : null}</span>
      <em>{end}</em>
      {tag ? <i>{tag}</i> : null}
    </li>
  );
}

function Day({ day, names }: { day: YearDay; names: YearRead["names"] }) {
  const label = new Date(`${day.day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "long", timeZone: "UTC" });
  return (
    <section className="yearDay">
      <h4>{label}</h4>
      <ul>
        {day.visits.map((visit) => (
          <Row key={visit.venueId} name={names[visit.venueId] ?? UNNAMED} detail={visit.usual ? `Your usual: ${visit.usual}` : undefined} end="Visited" />
        ))}
        {day.drinks.map((drink, index) => (
          <Row key={`${drink.venueId}-${index}`} name={drink.drink} detail={drink.venueName ?? undefined} end="Logged" />
        ))}
      </ul>
    </section>
  );
}

function chapterBody(chapter: YearChapter, { journey, names }: YearRead): { eyebrow: string; title: ReactNode; spoken?: string; big?: boolean; lede?: ReactNode; body?: ReactNode } {
  switch (chapter) {
    case "opening":
      return {
        eyebrow: "Your year, in pints",
        title: <YearTicker year={journey.year} through={journey.through} />,
        spoken: `Your year, in pints: ${journey.year}`,
        big: true,
        lede: journey.pubs > 0 ? `${plural(journey.days, "day")} out, ${plural(journey.pubs, "pub")}` : plural(journey.drinks, "drink") + " logged",
      };
    case "pubs": {
      const [first, second] = journey.topPubs;
      const local = first && first.visits > 1 && first.visits !== second?.visits;
      return {
        eyebrow: "Pubs visited",
        title: <CountUp value={journey.pubs} />,
        spoken: `Pubs visited: ${journey.pubs}`,
        big: true,
        lede: `${journey.days === 1 ? "on" : "across"} ${plural(journey.days, "day")} out`,
        body: (
          <ul className="yearRows">
            {journey.topPubs.map((pub, index) => (
              <Row key={pub.venueId} name={names[pub.venueId] ?? UNNAMED} end={plural(pub.visits, "visit")} tag={local && index === 0 ? "Your local" : undefined} />
            ))}
          </ul>
        ),
      };
    }
    case "drinks": {
      const most = journey.topDrinks[0]?.count ?? 1;
      return {
        eyebrow: "Drinks logged",
        title: <CountUp value={journey.drinks} />,
        spoken: `Drinks logged: ${journey.drinks}`,
        big: true,
        lede: journey.leadDrink ? <>Most often: <b>{journey.leadDrink}</b>, {most} times</> : "Every one has its price on the map",
        body: (
          <>
            <ul className="yearBars">
              {journey.topDrinks.map(({ name, count }) => (
                <li key={name}>
                  <span>{name}</span>
                  <i aria-hidden="true"><u style={{ inlineSize: `${Math.max(6, count / most * 100)}%` }} /></i>
                  <em>{count}</em>
                </li>
              ))}
            </ul>
            <p className="yearNote"><Info size={ICON_SIZE.inline} aria-hidden="true" /><span><b>Only drinks you logged count</b>A price you looked at or a stop you planned never does.</span></p>
          </>
        ),
      };
    }
    case "months":
      return { eyebrow: "Month by month", title: "Drag across your year", body: <YearMonths journey={journey} names={names} /> };
    case "timeline":
      return {
        eyebrow: "Day by day",
        title: [journey.pubs > 0 ? plural(journey.pubs, "pub") : "", journey.drinks > 0 ? `${plural(journey.drinks, "drink")} logged` : ""].filter(Boolean).join(", "),
        body: <div className="yearDays">{journey.timeline.map((day) => <Day key={day.day} day={day} names={names} />)}</div>,
      };
  }
}

export default function YearStory({ read, onClose, onShare, returnFocus }: {
  read: YearRead;
  onClose: () => void;
  /** Absent when the year holds no line a person could send. */
  onShare?: () => void;
  returnFocus: () => HTMLElement | null;
}) {
  const chapters = yearChapters(read.journey);
  const [at, setAt] = useState(0);
  const [replays, setReplays] = useState(0);
  const stage = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useDismissOnEscape(true, onClose, stage, true);

  const index = Math.min(at, chapters.length - 1);
  const chapter = chapters[index] ?? "opening";
  const next = chapters[index + 1];
  const { eyebrow, title, spoken, big, lede, body } = chapterBody(chapter, read);

  // Each chapter is announced by its heading, and starts at its top.
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [chapter, replays]);

  const turn = (to: number) => setAt(Math.min(Math.max(0, to), chapters.length - 1));
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
    event.preventDefault();
    turn(index + (event.key === "ArrowRight" ? 1 : -1));
  };

  return (
    <StoryDialog label="Your Year in Pints" className="yearStory yearStage" onClose={onClose} returnFocus={returnFocus}>
      <div ref={stage} className="yearStoryStage" data-chapter={chapter} onKeyDown={onKeyDown}>
        <YearRing scene={chapter} journey={read.journey} names={read.names} photos={read.photos} />
        <div className="yearShade" aria-hidden="true" />
        <header className="yearStoryTop">
          <nav aria-label="Parts of your year">
            {chapters.map((part, position) => (
              <button key={part} type="button" onClick={() => turn(position)} data-past={position < index || undefined}
                aria-current={position === index ? "step" : undefined}
                aria-label={`Part ${position + 1} of ${chapters.length}: ${part === "opening" ? "Your year" : NEXT_LABEL[part]}`}><i /></button>
            ))}
          </nav>
          <div>
            <span className="yearTag">{read.journey.year} · Only you see this</span>
            <button type="button" className="yearRound yearClose" onClick={onClose} aria-label="Close your year"><X size={20} aria-hidden="true" /></button>
          </div>
        </header>
        <div className="yearChapter" key={`${chapter}-${replays}`}>
          <p className="yearEyebrow">{eyebrow}</p>
          <h3 ref={heading} tabIndex={-1} aria-label={spoken} className={big ? "yearFigure" : undefined}>{title}</h3>
          {lede ? <p className="yearLede">{lede}</p> : null}
          {body}
        </div>
        <footer className="yearStoryNav">
          {index > 0 ? <button type="button" className="yearRound" onClick={() => turn(index - 1)} aria-label="Previous part"><ArrowLeft size={20} aria-hidden="true" /></button> : null}
          {next ? (
            <button type="button" className="yearGo" onClick={() => turn(index + 1)}>{NEXT_LABEL[next]}<ArrowRight size={ICON_SIZE.inline} aria-hidden="true" /></button>
          ) : (
            <>
              <button type="button" className="yearRound" onClick={() => { turn(0); setReplays((count) => count + 1); }} aria-label="Play it again"><RotateCcw size={ICON_SIZE.control} aria-hidden="true" /></button>
              {onShare
                ? <button type="button" className="yearGo" onClick={onShare}><Share2 size={16} aria-hidden="true" />Share my year</button>
                : <button type="button" className="yearGo" onClick={onClose}>Done</button>}
            </>
          )}
        </footer>
      </div>
    </StoryDialog>
  );
}
