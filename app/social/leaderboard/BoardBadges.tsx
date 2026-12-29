import { ICON_SIZE } from "@/lib/iconScale";
import { ChevronDown, ChevronLeft, ChevronRight, Grid3X3, HatGlasses, LockKeyhole, PanelsTopLeft, UserRoundPlus } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import type { OwnerPointsRead } from "@/components/profile/PassportData";
import { Button } from "@/components/ui/button";
import ReadUnavailable from "@/components/ui/read-unavailable";
import { authedActionFetch } from "@/lib/authedFetch";
import type { MatesBoardRow } from "@/lib/matesBoard";
import { hasPassportAreas } from "@/lib/passport";
import { discoveryBadgeCollection } from "@/lib/points";
import { computeBadges, nextBadgeProgress, normalizeHandle, profileStats, type Badge } from "@/lib/profiles";
import { discardBody } from "@/lib/responseBody";
import { safeLocalStorage } from "@/lib/safeStorage";
import { badgeVisitsFrom, type BadgeVisits } from "@/lib/visitBadges";
import ShareBadge from "./ShareBadge";
import "./boardBadges.css";

type Collection = { drops: Parameters<typeof profileStats>[0]; areas: string[]; badgeVisits?: BadgeVisits };
const artwork = ["first-pint", "price-scout", "pub-explorer", "cheap-legend", "across-town", "regular", "heritage-walker", "local-legend"];

export function useBoardBadges(handle: string | undefined, points: OwnerPointsRead) {
  const { user, handle: current } = useAuth();
  const [source, setSource] = useState<Collection | null>();
  const [attempt, setAttempt] = useState(0);
  const [pin, setPin] = useState<string>();
  const owner = user && handle && current === handle ? user.id : null;
  const key = owner ? `pubmax:board-badge:${owner}` : null;

  useEffect(() => {
    if (!key || !handle) return;
    const controller = new AbortController();
    const { signal } = controller;
    void authedActionFetch(`/api/pint-drops?author=${encodeURIComponent(handle)}`,
      { signal, cache: "no-store" }, { requiresIdentity: true })
      .then(response => {
        if (response.ok) return response.json();
        discardBody(response);
        return null;
      })
      .then((body: unknown) => {
        if (signal.aborted) return;
        if (!hasPassportAreas(body)) { setSource(null); return; }
        const drops = body.drops.filter(drop => normalizeHandle(drop.handle) === handle);
        setSource({ drops, areas: body.passportAreas, badgeVisits: badgeVisitsFrom(body) });
        try { setPin(safeLocalStorage()?.getItem(key) ?? undefined); } catch { /* Storage is optional. */ }
      })
      .catch(() => { if (!signal.aborted) setSource(null); });
    return () => controller.abort();
  }, [handle, key, attempt]);

  function wear(id: string) {
    if (!key) return;
    setPin(pin === id ? undefined : id);
    try {
      if (pin === id) safeLocalStorage()?.removeItem(key);
      else safeLocalStorage()?.setItem(key, id);
    } catch { /* Keep the pin for this visit. */ }
  }

  const stats = source && profileStats(source.drops, 0, source.badgeVisits);
  const items = source && stats && points.body && key ? [
    ...computeBadges(source.drops, stats),
    ...discoveryBadgeCollection(points.body.lines, source.areas),
  ].sort((a,b) => Number(b.earned) - Number(a.earned) || artwork.indexOf(a.id) - artwork.indexOf(b.id)) : [];
  return {
    items, wear, handle, owner,
    worn: items.find(item => item.id === pin && item.earned)?.id,
    progress: source && stats ? nextBadgeProgress(source.drops, stats) : [],
    unavailable: source === null || points.status === "unavailable",
    retry() { setAttempt(value => value + 1); points.retry(); },
  };
}

type Badges = ReturnType<typeof useBoardBadges>;
type Props = { badges: Badges; mates: MatesBoardRow[] };
type ShelfProps = Props & { selection: number | null; onSelect: (index: number | null) => void };

export function Patch({ id, locked = false }: { id: string; locked?: boolean }) {
  return <span className="boardPatch" aria-hidden="true" data-locked={locked || undefined}
    style={{ backgroundImage: `url(/brand/board/${id}.svg)` }} />;
}

function label(item: Badge) {
  return item.earned ? item.label : `${item.label}, locked`;
}

export function wornBadgeIndex(badges: Badges) {
  return Math.max(0, badges.items.findIndex(item => item.id === badges.worn));
}

export function BadgeShelf({ badges, mates, selection, onSelect }: ShelfProps) {
  const start = useRef(0);
  if (!badges.owner) return null;
  if (badges.unavailable) return <ReadUnavailable subject="your badges" onRetry={badges.retry} />;
  if (!badges.items.length) return null;
  const count = `${badges.items.filter(item => item.earned).length} of ${badges.items.length}`;
  const open = () => onSelect(wornBadgeIndex(badges));
  return (
    <section className="badgeShelf" aria-label="Your badges">
      <button type="button" className="badgeShelfHeading" onClick={open}
        onPointerDown={event => { start.current = event.clientY; event.currentTarget.setPointerCapture(event.pointerId); }}
        onPointerUp={event => { if (start.current - event.clientY > 30) open(); }}>
        <strong>Badges</strong><span>{count} <ChevronRight size={16} /></span>
      </button>
      <div className="badgeStrip">
        {badges.items.map((item, i) => (
          <button type="button" key={item.id} onClick={() => onSelect(i)} aria-label={label(item)}
            aria-pressed={badges.worn === item.id}>
            <Patch id={item.id} locked={!item.earned} />
          </button>
        ))}
      </div>
      {selection !== null && <BadgeDialog badges={badges} mates={mates} count={count}
        initial={selection} onClose={() => onSelect(null)} />}
    </section>
  );
}

function BadgeDialog({ badges, mates, count, initial, onClose }: Props & {
  count: string; initial: number; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(initial);
  const [mode, setMode] = useState<"single" | "grid" | "share">("single");
  const start = useRef<{ x: number; y: number } | null>(null);
  const moved = useRef(false);
  const grid = mode === "grid";
  const item = badges.items[index]!;
  const quest = badges.progress.find(row => row.badge.id === item.id);
  const wearing = badges.worn === item.id;
  const choose = (next: number) => {
    setIndex(Math.max(0, Math.min(badges.items.length - 1, next)));
    setMode("single");
  };
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  function begin(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0) return;
    moved.current = false;
    start.current = { x: event.clientX, y: event.clientY };
  }
  function end(event: PointerEvent) {
    if (!start.current || !event.isPrimary) return;
    const dx = event.clientX - start.current.x;
    const dy = event.clientY - start.current.y;
    start.current = null;
    if (dy > 54 && dy > Math.abs(dx)) { moved.current = true; onClose(); }
    else if (!grid && Math.abs(dx) > 28 && Math.abs(dx) > Math.abs(dy)) {
      moved.current = true;
      choose(index - Math.sign(dx));
    }
  }

  function wear() {
    const node = dialog.current!;
    const target = node.querySelector(".podiumFace")!;
    const patch = node.querySelector(".badgeFeatured .boardPatch")!;
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const from = patch.getBoundingClientRect();
      const to = target.getBoundingClientRect();
      const copy = patch.cloneNode(true) as HTMLElement;
      copy.classList.add("badgeFlight");
      Object.assign(copy.style, { width: from.width + "px", left: from.left + "px", top: from.top + "px" });
      node.append(copy);
      const x = to.left + to.width * 0.76 - from.left - from.width / 2;
      const y = to.bottom - to.width * 0.24 - from.top - from.height / 2;
      const flight = copy.animate([{ transform: "none" }, { transform: `translate(${x}px,${y}px) scale(${to.width * 0.4 / from.width})` }], {
        duration: 460, direction: wearing ? "reverse" : "normal", easing: "cubic-bezier(.22,.68,.21,1)",
      });
      flight.onfinish = () => copy.remove();
    }
    badges.wear(item.id);
  }

  return (
    <dialog ref={dialog} className="badgeDialog" aria-labelledby="badge-title"
      onCancel={onClose} onClick={event => { if (event.target === event.currentTarget) onClose(); }}
      onKeyDown={event => {
        if (mode !== "single") return;
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          choose(index + (event.key === "ArrowLeft" ? -1 : 1));
        }
      }}>
      <div className="badgePanel">
        <header onPointerDown={event => { begin(event); if (!(event.target as HTMLElement).closest("button")) event.currentTarget.setPointerCapture(event.pointerId); }} onPointerUp={end}>
          <span className="podiumFace">{badges.worn && <Patch id={badges.worn} />}</span>
          <div><h2 id="badge-title">Badges</h2><span>{count}</span></div>
          <button type="button" aria-label={grid ? "Show one badge" : "Show all badges"}
            onClick={() => setMode(grid ? "single" : "grid")}>
            {grid ? <PanelsTopLeft size={ICON_SIZE.control} /> : <Grid3X3 size={ICON_SIZE.control} />}
          </button>
          <button type="button" aria-label="Close badges" onClick={onClose}><ChevronDown size={ICON_SIZE.control} /></button>
        </header>
        <div className="badgeStage" data-grid={grid || undefined} onPointerDown={begin} onPointerUp={end}
          onPointerMove={event => {
            if (start.current && event.buttons && Math.hypot(event.clientX - start.current.x, event.clientY - start.current.y) > 7) event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerCancel={() => { start.current = null; }}>
          {badges.items.map((entry, i) => (
            <button key={entry.id} type="button" onClick={event => { if (!moved.current || !event.detail) choose(i); }}
              aria-label={label(entry)} tabIndex={grid || i === index ? 0 : -1}
              className={!grid && i === index ? "badgeFeatured" : undefined}
              aria-hidden={!grid && Math.abs(i-index)>1 || undefined}
              style={{ "--slot": i-index, "--distance": Math.abs(i-index) } as CSSProperties}>
              <Patch id={entry.id} locked={!entry.earned} />
            </button>
          ))}
        </div>
        {!grid && <div className="badgeInfo" aria-live="polite">
          <div className="badgePager">
            <button type="button" disabled={index === 0} aria-label="Previous badge" onClick={() => choose(index-1)}><ChevronLeft size={ICON_SIZE.control} /></button>
            <h3>{item.label}</h3>
            <button type="button" disabled={index === badges.items.length-1} aria-label="Next badge" onClick={() => choose(index+1)}><ChevronRight size={ICON_SIZE.control} /></button>
          </div>
          <p>{item.earned ? item.description : quest?.label ?? goal(item.id)}</p>
          {!item.earned && <span className="badgeLocked"><LockKeyhole size={16} /> Locked</span>}
        </div>}
        {mode === "single" && item.earned && <div className="badgeActions">
          <Button type="button" variant="inverse" size="large" shape="pill" onClick={wear}>
            <HatGlasses size={ICON_SIZE.inline} /> {wearing ? "Take it off" : "Wear it"}
          </Button>
          {mates.length > 0 && <Button type="button" variant="secondary" size="large" shape="pill" onClick={() => setMode("share")}>
            <UserRoundPlus size={ICON_SIZE.inline} /> Show a mate
          </Button>}
        </div>}
        {mode === "share" && item.earned && badges.handle && badges.owner && (
          <ShareBadge key={item.id} item={item} mates={mates} handle={badges.handle} owner={badges.owner}
            onCancel={() => setMode("single")} />
        )}
      </div>
    </dialog>
  );
}

function goal(id: string) {
  if (id === "price-scout") return "Log your first price.";
  if (id === "pub-explorer") return "Log a Pint Drop at five different pubs.";
  return "Fill three squares on your Borough bingo card.";
}
