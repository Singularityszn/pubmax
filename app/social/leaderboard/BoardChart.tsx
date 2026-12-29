import Link from "next/link";
import { ICON_SIZE } from "@/lib/iconScale";
import { ArrowLeft, ArrowRight, ChartNoAxesColumnIncreasing, ChevronDown, ListOrdered, UsersRound, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

import MapDoorLink from "@/components/nav/MapDoorLink";
import type { OwnerPointsRead } from "@/components/profile/PassportData";
import { Button } from "@/components/ui/button";
import { profilePath } from "@/lib/appLink";
import { authedActionFetch } from "@/lib/authedFetch";
import { CREW_BOARD_COPY, MATES_BOARD_COPY, rankMatesBoard, type MatesBoardAnswer, type MatesBoardRow } from "@/lib/matesBoard";
import { discardBody } from "@/lib/responseBody";
import { crewBoardPath, parseCrewListPage } from "@/lib/socialCrewsUi";
import { BadgeShelf, Patch, useBoardBadges, wornBadgeIndex } from "./BoardBadges";
import BoardInfo from "./BoardInfo";
import { boardFaceImage, boardFaces } from "./boardFaces";
import "./boardChart.css";

type Standing = MatesBoardRow & { place: number };
const periods = { week: "Week", month: "Month", lifetime: "All time" };
type Period = keyof typeof periods;
const spans = { week: " since Monday", month: " this month", lifetime: "" };

function points(total: number) {
  return `${total.toLocaleString("en-GB")} ${total === 1 ? "point" : "points"}`;
}

function ordinal(rank: number) {
  const digit = rank % 10;
  const suffix = rank % 100 >= 11 && rank % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][digit] ?? "th");
  return rank + suffix;
}

function lead(rows: Standing[], period: Period) {
  const me = rows.find(row => row.self);
  if (rows.length === 1 && me) return "Your points";
  if (!me) return "You and your mates";
  if (rows.every(row => row.total === 0)) return `No points${spans[period]} yet`;
  const ahead = rows[me.place - 2];
  const shared = rows.filter(row => row.place === me.place).length > 1;
  const place = `You’re ${shared ? "joint " : ""}${ordinal(me.place)}`;
  if (!ahead) {
    const next = rows.find(row => row.place > me.place);
    if (shared || !next) return place;
    const clear = me.total - next.total;
    return `${place} · ${clear.toLocaleString("en-GB")} ${clear === 1 ? "pt" : "pts"} clear of @${next.handle}`;
  }
  const gap = ahead.total - me.total;
  return `${place} · ${gap.toLocaleString("en-GB")} ${gap === 1 ? "pt" : "pts"} behind @${ahead.handle}`;
}

/** One person's points beside the reader's own, for the period on screen. */
function Compare({ row, me, period, onClose, onBadges }: {
  row: Standing; me?: Standing; period: Period; onClose: () => void; onBadges?: () => void;
}) {
  const gap = me ? row.total - me.total : 0;
  const detail = row.self ? (period === "lifetime" ? `All time · Level ${row.level}` : `From public prices${spans[period]}`)
    : !me ? `Level ${row.level}`
    : gap === 0 ? "Neck and neck with you"
    : `${points(Math.abs(gap))} ${gap > 0 ? "ahead of" : "behind"} you`;
  return (
    <div className="podiumCard podiumCompare">
      <div>
        <strong>{row.self ? "Your" : `@${row.handle}’s`} {points(row.total)}</strong>
        <p>{detail}</p>
      </div>
      {row.self && onBadges
        ? <button type="button" className="podiumCardGo" onClick={onBadges}>My badges</button>
        : <Link<string> className="podiumCardGo" prefetch={false} href={profilePath(row.handle)}>Profile</Link>}
      <button type="button" className="podiumCardClose" aria-label="Close comparison" onClick={onClose}><X size={ICON_SIZE.control} /></button>
    </div>
  );
}

function Invitation({ alone, crew, span }: { alone: boolean; crew: boolean; span: string }) {
  const copy = crew ? CREW_BOARD_COPY : MATES_BOARD_COPY;
  return (
    <div className="podiumCard podiumInvitation">
      <div>
        <strong>{alone ? copy.noMatesTitle : "It’s all to play for."}</strong>
        <p>{alone ? copy.noMatesBody : `Nobody has points${span || " yet"}. Log a public pint price to get on the board.`}</p>
      </div>
      {!alone ? <MapDoorLink className="podiumCardGo" door="/map?log=1">Log a price</MapDoorLink>
        : !crew && <Link className="podiumCardGo" prefetch={false} href="/social">Find your lot</Link>}
    </div>
  );
}

const EMPTY_PLACES = [4, 2, 5, 7];

function Podium({ standings, worn, selected, onSelect }: {
  standings: Standing[]; worn?: string; selected?: string; onSelect: (handle?: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const self = useRef<HTMLButtonElement>(null);
  const lean = useRef({ left: 0, timer: 0 });
  const previous = useRef(new Map<string, { x: number; y: number }>());
  const [offscreen, setOffscreen] = useState<"left" | "right" | null>(null);
  const drag = useRef<{ x: number; left: number; moved: boolean } | null>(null);
  const avatars = boardFaces(standings.filter(row => !row.self));
  const top = standings.length;
  const alone = top === 1 && standings[0]!.self;
  const scoreless = standings.every(row => row.total === 0);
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
    const pull = Math.max(-7, Math.min(7, (track.scrollLeft - lean.current.left) * .35));
    lean.current.left = track.scrollLeft;
    track.style.setProperty("--lean", `${pull}deg`);
    window.clearTimeout(lean.current.timer);
    lean.current.timer = window.setTimeout(() => track.style.setProperty("--lean", "0deg"), 90);
    setOffscreen(x < 0 ? "left" : x > track.clientWidth ? "right" : null);
  }

  const order = standings.map(row => row.handle + ":" + row.place).join(",");
  useLayoutEffect(() => {
    align(false);
    const track = ref.current;
    if (!track || !track.animate || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const positions = previous.current;
    for (const column of track.querySelectorAll("button")) {
      const old = positions.get(column.dataset.handle!);
      const x = column.offsetLeft - track.scrollLeft;
      const y = column.offsetTop;
      if (old) {
        column.firstElementChild?.animate([
          { transform: `translate(${old.x - x}px, ${old.y - y}px)` },
          { transform: "translateY(-9px) scale(.98,1.03)", offset: .72 },
          { transform: "none" },
        ], { duration: 640, easing: "ease-in-out" });
      }
      positions.set(column.dataset.handle!, { x, y });
    }
  }, [order]);

  useLayoutEffect(() => {
    const track = ref.current;
    if (!track || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => { align(false); checkPosition(); });
    observer.observe(track);
    const motion = lean.current;
    return () => { observer.disconnect(); window.clearTimeout(motion.timer); };
  }, []);

  return (
    <div className="podium">
      <div className="podiumTrack" ref={ref} role="group" aria-label="Scores from lowest to highest"
        onScroll={checkPosition}
        onKeyDown={event => {
          const current = event.target as HTMLElement;
          const next = event.key === "ArrowRight" ? current.nextElementSibling :
            event.key === "ArrowLeft" ? current.previousElementSibling : null;
          if (next instanceof HTMLButtonElement) { event.preventDefault(); next.focus(); }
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
        onClickCapture={event => { if (event.detail && drag.current?.moved) { event.preventDefault(); event.stopPropagation(); } }}
      >
        {alone && EMPTY_PLACES.slice(0, 2).map(face => <EmptyPlace key={face} face={face} />)}
        {standings.slice().reverse().map(({ handle, place, total, self: you }, i) => {
          const face = you ? 0 : avatars.get(handle);
          const local = Math.max(0, Math.min(1, (steps + start - place) / Math.max(1, steps)));
          const rise = scoreless ? 0.2 : top > 1 ? local * 0.65 + (top - place) / (top - 1) * 0.35 : 0.45;
          const score = total.toLocaleString("en-GB");
          return (
            <button type="button" key={handle} className="podiumColumn" ref={you ? self : undefined}
              data-handle={handle} aria-pressed={selected === handle}
              onClick={() => onSelect(selected === handle ? undefined : handle)} data-face={face} data-you={you || undefined}
              aria-label={`${you ? "You" : "@" + handle}, ${scoreless ? "" : `${ordinal(place)}, `}${points(total)}`}
              style={{ "--rise": rise, "--delay": `${Math.min(i, 9) * 32}ms` } as CSSProperties}>
              <span className="podiumPaint">
                <span className="podiumFace" style={{ backgroundImage: boardFaceImage(face) }}>
                  {you && worn && <Patch id={worn} />}
                </span>
                <span className="podiumName" title={handle}>{you ? "You" : `@${handle}`}</span>
                {!scoreless && <span className="podiumPlace">{place}</span>}
                <span className="podiumScore">{score} {total === 1 ? "pt" : "pts"}</span>
              </span>
            </button>
          );
        })}
        {alone && EMPTY_PLACES.slice(2).map(face => <EmptyPlace key={face} face={face} />)}
      </div>
      {offscreen && <button type="button" className={`podiumBack ${offscreen}`} onClick={() => align(true)}>
        {offscreen === "left" && <ArrowLeft size={ICON_SIZE.inline} />} Find me {offscreen === "right" && <ArrowRight size={ICON_SIZE.inline} />}
      </button>}
    </div>
  );
}

function EmptyPlace({ face }: { face: number }) {
  return (
    <span className="podiumColumn podiumEmpty" aria-hidden="true">
      <span className="podiumPaint"><span className="podiumFace" style={{ backgroundImage: boardFaceImage(face) }} /></span>
    </span>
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
      .then(async response => {
        if (response.ok) return parseCrewListPage(await response.json());
        discardBody(response);
        return null;
      })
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
        <UsersRound size={ICON_SIZE.inline} /><span>{current ?? "Mates"}</span><ChevronDown size={16} />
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
  const [selected, setSelected] = useState<string>();
  const scene = useRef<HTMLDivElement>(null);
  const [badge, setBadge] = useState<number | null>(null);
  const badges = useBoardBadges(board.rows.find(row => row.self)?.handle, read);
  const canFilter = board.rows.length > 0 && board.rows.every(row => row.pricePoints);
  const active = canFilter ? period : "lifetime";
  const standings = rankMatesBoard(board.rows.map(row => ({
    ...row, total: active === "lifetime" ? row.total : row.pricePoints![active],
  })));
  const me = standings.find(row => row.self);
  const chosen = standings.find(row => row.handle === selected);
  const alone = standings.length === 1 && Boolean(me);
  const scoreless = standings.length > 0 && standings.every(row => row.total === 0);
  const invitation = (alone || scoreless) &&
    <Invitation alone={alone} crew={Boolean(board.crewTitle)} span={spans[active]} />;
  function closeCompare() {
    scene.current?.querySelector<HTMLButtonElement>('.podiumColumn[aria-pressed="true"]')?.focus({ preventScroll: true });
    setSelected(undefined);
  }
  return (
    <div className="boardScene" ref={scene}>
      <header className="podiumHead">
        <div className="podiumTitle">
          <h2 id="mates-board-title">Leaderboard</h2>
          <p aria-live="polite">{lead(standings, active)}</p>
          <BoardInfo dated={canFilter} />
        </div>
        <div className="podiumTools" data-crew={board.crewTitle ? true : undefined}>
          <CrewPicker current={board.crewTitle} />
          <Button type="button" variant="ghost" size="icon" aria-label={showList ? "Show chart" : "Show rankings list"}
            onClick={() => setShowList(!showList)}>
            {showList ? <ChartNoAxesColumnIncreasing size={ICON_SIZE.control} /> : <ListOrdered size={ICON_SIZE.control} />}
          </Button>
        </div>
        {canFilter && <div className="podiumPeriods" role="group" aria-label="Score period"
          style={{ "--period": Object.keys(periods).indexOf(active) } as CSSProperties}>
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
      {showList ? <div className="podiumList">{list(standings)}{invitation}</div> : (
        <div className="podiumStage" onKeyDown={event => { if (event.key === "Escape" && chosen) closeCompare(); }}>
          <Podium standings={standings} worn={badges.worn} selected={selected} onSelect={setSelected} />
          <div aria-live="polite">{chosen ? <Compare row={chosen} me={me} period={active} onClose={closeCompare}
            onBadges={badges.items.length ? () => setBadge(wornBadgeIndex(badges)) : undefined} /> : invitation}</div>
        </div>
      )}
      <BadgeShelf badges={badges} mates={board.rows.filter(row => !row.self)}
        selection={badge} onSelect={setBadge} />
    </div>
  );
}
