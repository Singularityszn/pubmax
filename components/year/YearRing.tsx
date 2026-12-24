"use client";

import Image from "next/image";
import { useEffect, useRef, type PointerEvent } from "react";

import { prefersReducedMotion } from "@/lib/reducedMotion";
import { MONTHS } from "@/lib/palYear";
import type { YearChapter } from "@/lib/yearJourney";
import type { YearRead } from "@/components/year/useYearRecords";

import "./yearRing.css";

// The ring of London behind the Year in Pints: the person's own pubs, set
// between the captain's photographs of the city (public/landing/london-collage).
// A pub shows the person's own photo of it, or its name on a pub sign. It
// never borrows a photograph of some other pub. The ring is a picture of what
// the chapters say in words, so a screen reader passes over it.

const LONDON = [
  ["parliament-big-ben", "Westminster"],
  ["thames-st-pauls", "Blackfriars"],
  ["leadenhall-boxhall", "Leadenhall Market"],
  ["southwark-shard", "Southwark"],
  ["crown-tavern", "Clerkenwell"],
  ["canary-wharf-sunset", "Canary Wharf"],
  ["exhibition-road", "Exhibition Road"],
  ["crossrail-walkway", "Crossrail Place"],
  ["canary-wharf-night", "Canary Wharf"],
  ["canary-wharf-rooftop", "Canary Wharf"],
] as const;
const MAX_PUBS = 8;
const CARD_WIDTH = 108;

export type RingScene = "intro" | YearChapter;
type Camera = { tilt: number; zoom: number; spread: number; dim: number; speed: number };
const CAMERAS: Record<RingScene, Camera> = {
  intro: { tilt: -13, zoom: 1, spread: 0, dim: 1, speed: 8 },
  opening: { tilt: -19, zoom: 1.25, spread: 13, dim: 0.85, speed: 30 },
  pubs: { tilt: -9, zoom: 1.95, spread: 0, dim: 1, speed: 6 },
  drinks: { tilt: -9, zoom: 1.95, spread: 0, dim: 1, speed: -6 },
  months: { tilt: -7, zoom: 2.2, spread: 0, dim: 0.9, speed: 4 },
  timeline: { tilt: -6, zoom: 2.5, spread: 0, dim: 0.7, speed: 3 },
};
const PERSPECTIVE = 760;

type Card = { key: string; title: string; place: string; london?: string; photo?: string };

function ringCards({ journey, names, photos }: Pick<YearRead, "journey" | "names" | "photos">): Card[] {
  const pubs: Card[] = [];
  const seen = new Set<string>();
  for (const { day, visits } of journey.timeline) {
    for (const { venueId } of visits) {
      const place = names[venueId];
      if (seen.has(venueId) || !place || pubs.length >= MAX_PUBS) continue;
      seen.add(venueId);
      pubs.push({ key: venueId, title: MONTHS[Number(day.slice(5, 7)) - 1] ?? "", place, photo: photos[venueId] });
    }
  }
  return LONDON.flatMap(([id, place], index) => {
    const pub = pubs[index];
    return [{ key: id, title: "London", place, london: id }, ...(pub ? [pub] : [])];
  });
}

export default function YearRing({ scene, ...read }: { scene: RingScene } & Pick<YearRead, "journey" | "names" | "photos">) {
  const stage = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const motion = useRef({ rotation: 0, velocity: 0, camera: null as (Camera & { y: number }) | null });
  const drag = useRef<{ id: number; x: number; from: number; lastX: number; lastTime: number } | null>(null);
  const redraw = useRef<() => void>(() => {});
  const cards = ringCards(read);
  const count = cards.length;
  // A pub name can arrive late and swap one card for another, at the same count.
  const order = cards.map((card) => card.key).join(" ");

  useEffect(() => {
    const box = stage.current;
    const spinner = ring.current;
    if (!box || !spinner) return;
    const still = prefersReducedMotion();
    const target = CAMERAS[scene];
    const items = [...spinner.children] as HTMLElement[];
    const step = 360 / count;
    const radius = CARD_WIDTH / (2 * Math.tan(Math.PI / count));
    let height = box.clientHeight;
    let frame = 0;
    let last = 0;

    // Where the front card sits, measured from the top of the stage.
    const goalY = () => {
      const front = PERSPECTIVE / (PERSPECTIVE + radius * (target.zoom - 1));
      const band = Math.min(Math.max(150, height * 0.3), 270);
      const at = scene === "intro" ? height * 0.5 : scene === "opening" ? height * 0.52 : band * 0.66;
      return (at - height / 2) / front;
    };
    const draw = (elapsed: number) => {
      const state = motion.current;
      const next = { ...target, y: goalY() };
      const ease = still ? 1 : Math.min(1, elapsed / 260);
      const camera = state.camera ??= { ...next };
      for (const key of Object.keys(next) as (keyof typeof next)[]) camera[key] += (next[key] - camera[key]) * ease;
      if (!drag.current && !still) state.rotation += (camera.speed + state.velocity) * elapsed / 1000;
      state.velocity *= Math.pow(0.92, elapsed / 16);
      spinner.style.transform = `translateY(${camera.y}px) translateZ(${-radius * camera.zoom}px) rotateX(${camera.tilt}deg) rotateY(${state.rotation}deg)`;
      items.forEach((item, index) => {
        const depth = Math.cos((index * step + state.rotation) * Math.PI / 180);
        const light = (0.14 + 0.86 * Math.pow((depth + 1) / 2, 1.6)) * camera.dim;
        item.style.transform = `rotateY(${index * step}deg) translateY(${(index - (count - 1) / 2) * camera.spread}px) translateZ(${radius}px)`;
        item.style.filter = `brightness(${light.toFixed(3)})`;
        item.dataset.front = String(depth > 0.55);
      });
    };
    const loop = (now: number) => {
      draw(Math.min(64, now - (last || now)));
      last = now;
      frame = requestAnimationFrame(loop);
    };
    redraw.current = () => { if (still) draw(0); };

    // Off screen, the ring costs nothing.
    const visible = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(frame);
      last = 0;
      if (entry?.isIntersecting && !still) frame = requestAnimationFrame(loop);
    });
    const resized = new ResizeObserver(() => { height = box.clientHeight; redraw.current(); });
    draw(0);
    visible.observe(box);
    resized.observe(box);
    return () => {
      cancelAnimationFrame(frame);
      visible.disconnect();
      resized.disconnect();
    };
  }, [scene, count, order]);

  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, x: event.clientX, from: motion.current.rotation, lastX: event.clientX, lastTime: event.timeStamp };
    motion.current.velocity = 0;
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const held = drag.current;
    if (held?.id !== event.pointerId) return;
    motion.current.rotation = held.from + (event.clientX - held.x) * 0.3;
    const speed = (event.clientX - held.lastX) / Math.max(1, event.timeStamp - held.lastTime) * 300;
    motion.current.velocity = Math.min(420, Math.max(-420, speed));
    held.lastX = event.clientX;
    held.lastTime = event.timeStamp;
    redraw.current();
  };
  const release = () => { drag.current = null; };

  return (
    <div ref={stage} className="yearRingStage" aria-hidden="true"
      onPointerDown={down} onPointerMove={move} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}>
      <div ref={ring} className="yearRing">
        {cards.map((card) => (
          <div key={card.key} className="yearRingCard">
            {card.london
              ? <Image src={`/landing/london-collage/${card.london}-640.webp`} alt="" width={96} height={128} draggable={false} />
              : card.photo
                // eslint-disable-next-line @next/next/no-img-element -- a signed photo URL of the person's own
                ? <img src={card.photo} alt="" width={96} height={128} draggable={false} loading="lazy" />
                : <strong className="yearRingSign">{card.place}</strong>}
            <span className="yearRingLabel"><b>{card.title}</b>{card.london || card.photo ? card.place : null}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
