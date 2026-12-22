import Link from "next/link";
import { ArrowLeft, ArrowRight, ChartNoAxesColumnIncreasing, ChevronDown, ListOrdered, UsersRound } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

import type { OwnerPointsRead } from "@/components/profile/PassportData";
import { Button } from "@/components/ui/button";
import { profilePath } from "@/lib/appLink";
import { authedActionFetch } from "@/lib/authedFetch";
import { rankMatesBoard, type MatesBoardAnswer, type MatesBoardRow } from "@/lib/matesBoard";
import { crewBoardPath, parseCrewListPage } from "@/lib/socialCrewsUi";
import { BadgeShelf, useBoardBadges, Patch } from "./BoardBadges";
import { boardFaces } from "./boardFaces";
import "./boardChart.css";

type Standing = MatesBoardRow & { place: number };
const periods = { week: "Week", month: "Month", lifetime: "All time" };
type Period = keyof typeof periods;

function ordinal(rank: number) {
  const digit = rank % 10;
  const suffix = rank % 100 >= 11 && rank % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][digit] ?? "th");
  return rank + suffix;
}

function lead(rows: Standing[]) {
  const me = rows.find(row => row.self);
  if (!me || rows.length < 2) return "You and your mates";
  const ahead = rows[me.place - 2];
  const shared = rows.filter(row => row.place === me.place).length > 1;
  const place = `You’re ${shared ? "joint " : ""}${ordinal(me.place)}`;
  if (!ahead) return place;
  const gap = ahead.total - me.total;
  return `${place} · ${gap.toLocaleString("en-GB")} ${gap === 1 ? "pt" : "pts"} behind @${ahead.handle}`;
}

function Podium({ standings, worn }: { standings: Standing[]; worn?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const self = useRef<HTMLAnchorElement>(null);
  const previous = useRef(new Map<string, { x: number; y: number }>());
  const [offscreen, setOffscreen] = useState<"left" | "right" | null>(null);
  const drag = useRef<{ x: number; left: number; moved: boolean } | null>(null);
  const avatars = boardFaces(standings.filter(row => !row.self));
  const top = standings.length;
  const steps = Math.min(8, top - 1);
  const mine = standings.find(row => row.self)?.place ?? 1;
  const start = Math.max(1, Math.min(mine - 4, top - steps));

  function align(smooth: boolean) {
    const track = ref.current;
    const target = self.current ?? track?.lastElementChild;
    if (!track || !(target instanceof HTMLElement)) return;
    track.scrollTo?.({
      left: target.offsetLeft + (target.offsetWidth - track.clientWidth) / 2,
      behavior: smooth && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "instant",
    });
  }

  function checkPosition() {
    const track = ref.current;
    const me = self.current;
    if (!track || !me) return;
    const x = me.offsetLeft + me.offsetWidth / 2 - track.scrollLeft;
    setOffscreen(x < 0 ? "left" : x > track.clientWidth ? "right" : null);
  }

  const order = standings.map(row => row.handle + ":" + row.place).join(",");
  useLayoutEffect(() => {
    align(false);
    const track = ref.current;
    if (!track || !track.animate || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const positions = previous.current;
    for (const link of track.querySelectorAll("a")) {
      const old = positions.get(link.href);
      const x = link.offsetLeft - track.scrollLeft;
      const y = link.offsetTop;
      if (old) {
        link.firstElementChild?.animate([
          { transform: `translate(${old.x - x}px, ${old.y - y}px)` },
          { transform: "none" },
        ], { duration: 480, easing: "cubic-bezier(.22,.83,.26,1.04)" });
      }
      positions.set(link.href, { x, y });
    }
  }, [order]);

  useLayoutEffect(() => {
    const track = ref.current;
    if (!track || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => { align(false); checkPosition(); });
    observer.observe(track);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="podium">
      <div className="podiumTrack" ref={ref} role="group" aria-label="Scores from lowest to highest"
        onScroll={checkPosition}
        onKeyDown={event => {
          const current = event.target as HTMLElement;
          const next = event.key === "ArrowRight" ? current.nextElementSibling :
            event.key === "ArrowLeft" ? current.previousElementSibling : null;
          if (next instanceof HTMLElement) { event.preventDefault(); next.focus(); }
        }}
        onPointerDown={event => {
          drag.current = event.pointerType === "mouse" && event.button === 0
            ? { x: event.clientX, left: event.currentTarget.scrollLeft, moved: false } : null;
        }}
        onPointerMove={event => {
          const pointer = drag.current;
          if (!pointer || !event.buttons || event.currentTarget.scrollWidth <= event.currentTarget.clientWidth) return;
          const delta = pointer.x - event.clientX;
          if (!pointer.moved && Math.abs(delta) < 6) return;
          pointer.moved = true;
          event.currentTarget.setPointerCapture(event.pointerId);
          event.currentTarget.scrollLeft = pointer.left + delta;
        }}
        onClickCapture={event => { if (event.detail && drag.current?.moved) event.preventDefault(); }}
      >
        {standings.slice().reverse().map(({ handle, place, total, level, self: you }, i) => {
          const face = you ? 0 : avatars.get(handle);
          const local = Math.max(0, Math.min(1, (steps + start - place) / Math.max(1, steps)));
          const rise = top > 1 ? local * 0.65 + (top - place) / (top - 1) * 0.35 : 0.45;
          const score = total.toLocaleString("en-GB");
          return (
            <Link<string> key={handle} className="podiumColumn" ref={you ? self : undefined} prefetch={false}
              href={profilePath(handle)} draggable={false} data-face={face} data-you={you || undefined}
              aria-label={`${you ? "You" : "@" + handle}, ${ordinal(place)}, ${score} ${total === 1 ? "point" : "points"}, Level ${level}`}
              style={{ "--rise": rise, "--delay": `${Math.min(i, 9) * 32}ms` } as CSSProperties}>
              <span className="podiumPaint">
                <span className="podiumFace" style={{ backgroundImage: `url(/brand/board/mate-${face}.svg)` }}>
                  {you && worn && <Patch id={worn} />}
                </span>
                <span className="podiumName" title={handle}>{you ? "You" : `@${handle}`}</span>
                <span className="podiumPlace">{place}</span>
                <span className="podiumScore">{score} {total === 1 ? "pt" : "pts"}</span>
              </span>
            </Link>
          );
        })}
      </div>
      {offscreen && <button type="button" className={`podiumBack ${offscreen}`} onClick={() => align(true)}>
        {offscreen === "left" && <ArrowLeft size={17} />} You {offscreen === "right" && <ArrowRight size={17} />}
      </button>}
    </div>
  );
}

function CrewPicker({ current }: { current?: string }) {
  const [choices, setChoices] = useState<ReturnType<typeof parseCrewListPage>>();
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const { signal } = controller;
    function outside(event: PointerEvent) {
      if (!wrapper.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", outside, { signal });
    void authedActionFetch("/api/social/crews", { signal, cache: "no-store" }, { requiresIdentity: true })
      .then(async response => response.ok ? parseCrewListPage(await response.json()) : null)
      .catch(() => null)
      .then(body => { if (!signal.aborted) setChoices(body); });
    return () => controller.abort();
  }, [open]);
  return (
    <div className="podiumPicker" ref={wrapper}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
      onKeyDown={event => {
        if (event.key === "Escape") { setOpen(false); wrapper.current?.querySelector("button")?.focus(); }
      }}>
      <button type="button" aria-expanded={open} onClick={() => { setChoices(undefined); setOpen(!open); }}>
        <UsersRound size={17} /><span>{current ?? "Mates"}</span><ChevronDown size={16} />
      </button>
      {open && <nav aria-label="Choose a leaderboard">
        <Link href="/social/leaderboard" prefetch={false} onClick={() => setOpen(false)}>Mates</Link>
        {choices === undefined && <p role="status">Reading crews…</p>}
        {choices === null && <p role="status">Couldn’t load your crews.</p>}
        {choices?.items.map(item => <Link<string> key={item.crewId} href={crewBoardPath(item.crewId)}
          prefetch={false} onClick={() => setOpen(false)}>{item.title}</Link>)}
        <Link href="/social/list" prefetch={false}>My list</Link>
      </nav>}
    </div>
  );
}

export default function BoardChart({ board, list, read }: { board: MatesBoardAnswer; read: OwnerPointsRead; list: (rows: Standing[]) => ReactNode }) {
  const [period, setPeriod] = useState<Period>("lifetime");
  const [showList, setShowList] = useState(false);
  const badges = useBoardBadges(board.rows.find(row => row.self)?.handle, read);
  const canFilter = board.rows.length > 0 && board.rows.every(row => row.pricePoints);
  const active = canFilter ? period : "lifetime";
  const standings = rankMatesBoard(board.rows.map(row => ({
    ...row, total: active === "lifetime" ? row.total : row.pricePoints![active],
  })));
  return (
    <div className="boardScene">
      <header className="podiumHead">
        <div className="podiumTitle">
          <h2 id="mates-board-title">Leaderboard</h2>
          <p aria-live="polite">{standings.length === 1 && standings[0]?.self ? "Your points" : lead(standings)}</p>
        </div>
        <div className="podiumTools">
          <CrewPicker current={board.crewTitle} />
          <Button type="button" variant="ghost" aria-label={showList ? "Show chart" : "Show rankings list"}
            onClick={() => setShowList(!showList)}>
            {showList ? <ChartNoAxesColumnIncreasing /> : <ListOrdered />}
          </Button>
        </div>
        {canFilter && <div className="podiumPeriods" role="group" aria-label="Score period">
          {(Object.keys(periods) as Period[]).map(key => (
            <button type="button" key={key} aria-pressed={active === key} onClick={() => setPeriod(key)}>
              {periods[key]}
            </button>
          ))}
        </div>}
      </header>
      {active !== "lifetime" && <p className="podiumCaption">
        Points from public prices logged {active === "week" ? "since Monday" : "this month"}.
      </p>}
      {showList ? <div className="podiumList">{list(standings)}</div> : <Podium standings={standings} worn={badges.worn} />}
      <BadgeShelf badges={badges} mates={board.rows.filter(row => !row.self)} />
    </div>
  );
}
