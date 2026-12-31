"use client";

import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { IconButton } from "@/components/ui/icon-button";
import { ICON_SIZE } from "@/lib/iconScale";
import { saveDataPreferred } from "@/lib/mapLocationPrompt";
import { prefersReducedMotion } from "@/lib/reducedMotion";
import "./londonPals.css";

// The captain's own London photographs (public/landing/london-collage), each with a
// Pal drawn from its 3D model (public/landing/london-pals).
const SCENES = [
  { photo: "parliament-big-ben", place: "Westminster", pal: "corgi", palWidth: 502, focus: "50% 62%" },
  { photo: "canary-wharf-sunset", place: "Canary Wharf", pal: "cat", palWidth: 486, focus: "50% 55%" },
  { photo: "southwark-shard", place: "Southwark", pal: "fox", palWidth: 409, focus: "50% 58%" },
  { photo: "thames-st-pauls", place: "Blackfriars", pal: "pigeon", palWidth: 448, focus: "50% 50%" },
  { photo: "canary-wharf-night", place: "Canary Wharf", pal: "robin", palWidth: 425, focus: "50% 45%" },
] as const;

const SCENE_MS = 6000;
// Phones ask for half the width: the 640 px file is still sharp there, at a quarter of the bytes.
const SIZES = "(min-width: 1024px) 38rem, (min-width: 600px) 32rem, 50vw";

const sources = (photo: string, format: "avif" | "webp") =>
  [640, 1280].map((width) => `/landing/london-collage/${photo}-${width}.${format} ${width}w`).join(", ");

/** Pub Pals out in London, one place at a time. Decoration: it names no pub and no price. */
export default function LondonPals() {
  const [turn, setTurn] = useState(0);
  const [ahead, setAhead] = useState(1);
  const [playing, setPlaying] = useState(false);
  const frame = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const start = window.requestAnimationFrame(() => {
      setPlaying(!prefersReducedMotion() && !saveDataPreferred() && (frame.current?.offsetHeight ?? 0) > 0);
    });
    const motion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const stop = () => { if (motion?.matches) setPlaying(false); };
    motion?.addEventListener("change", stop);
    return () => {
      window.cancelAnimationFrame(start);
      motion?.removeEventListener("change", stop);
    };
  }, []);
  useEffect(() => {
    if (!playing) return;
    let left = false;
    // This place stays until the next one is ready to draw. One that fails to load is skipped.
    const timer = window.setInterval(async () => {
      const next = frame.current?.querySelectorAll(".londonPalsScene")[(turn + ahead) % SCENES.length];
      if (!next) return;
      const ready = await Promise.all(Array.from(next.querySelectorAll("img"), (image) => image.decode())).then(() => true, () => false);
      if (left) return;
      if (ready) setTurn(turn + ahead);
      setAhead(ready || ahead === SCENES.length - 1 ? 1 : ahead + 1);
    }, SCENE_MS);
    return () => {
      left = true;
      window.clearInterval(timer);
    };
  }, [playing, turn, ahead]);

  const current = turn % SCENES.length;
  return (
    <div ref={frame} className="londonPals" data-playing={playing}>
      {SCENES.map(({ photo, place, pal, palWidth, focus }, index) => {
        // The next place loads while this one shows.
        if (index > turn + (playing ? ahead : 0)) return null;
        return (
          <div key={photo} className="londonPalsScene" data-current={index === current} aria-hidden="true">
            <picture>
              <source type="image/avif" srcSet={sources(photo, "avif")} sizes={SIZES} />
              <img className="londonPalsPhoto" src={`/landing/london-collage/${photo}-640.webp`} srcSet={sources(photo, "webp")} sizes={SIZES}
                alt="" width={1280} height={1707} decoding="async" fetchPriority={index === 0 ? "high" : "auto"} style={{ objectPosition: focus }} />
            </picture>
            <img className="londonPalsPal" src={`/landing/london-pals/${pal}.webp`} alt="" width={palWidth} height={560} decoding="async" />
            <span className="londonPalsPlace">{place}</span>
          </div>
        );
      })}
      <IconButton className="londonPalsToggle" aria-label={playing ? "Pause pictures" : "Play pictures"} onClick={() => setPlaying((value) => !value)}>
        {playing ? <Pause size={ICON_SIZE.inline} aria-hidden="true" /> : <Play size={ICON_SIZE.inline} aria-hidden="true" />}
      </IconButton>
    </div>
  );
}
