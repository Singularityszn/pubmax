"use client";

import { Images } from "lucide-react";
import { type CSSProperties, useEffect, useRef } from "react";

import { type AlbumPerson, type AlbumPhoto, tilePlace } from "@/lib/nightAlbum";
import { prefersReducedMotion } from "@/lib/reducedMotion";

const GATHER_MS = 900;
const TAP_MS = 300;
const TILES = 20;
const FACES: Array<[x: number, y: number]> = [[50, 7], [91, 50], [9, 50], [50, 93], [88, 14], [12, 14]];

/** The scattered photos and the one button that pulls them together. */
export default function GatherPhotos({ people, photos, gathered, onGathered }: {
  people: AlbumPerson[];
  photos: AlbumPhoto[];
  gathered: boolean;
  onGathered: () => void;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const hold = useRef({ frame: 0, progress: 0, direction: 0, started: 0 });

  useEffect(() => {
    const state = hold.current;
    return () => cancelAnimationFrame(state.frame);
  }, []);

  function paint(progress: number) {
    hold.current.progress = progress;
    stage.current?.style.setProperty("--p", String(progress));
  }

  function finish() {
    cancelAnimationFrame(hold.current.frame);
    hold.current.direction = 0;
    stage.current?.style.removeProperty("--p");
    onGathered();
  }

  function move(direction: 1 | -1) {
    const state = hold.current;
    cancelAnimationFrame(state.frame);
    state.direction = direction;
    if (direction > 0 && prefersReducedMotion()) return finish();
    let last = performance.now();
    const tick = (now: number) => {
      const next = Math.min(Math.max(state.progress + direction * (now - last) / GATHER_MS, 0), 1);
      last = now;
      paint(next);
      if (next === 1) finish();
      else if (next > 0 || direction > 0) state.frame = requestAnimationFrame(tick);
    };
    state.frame = requestAnimationFrame(tick);
  }

  // A tap finishes the gather by itself, so nobody has to be able to hold.
  function release() {
    if (hold.current.direction > 0 && performance.now() - hold.current.started > TAP_MS) move(-1);
  }

  const tiles = photos.filter((photo) => photo.url).slice(0, TILES);
  return (
    <>
      <div ref={stage} className="gatherPhotos" data-gathered={gathered || undefined}>
        {tiles.map((photo, index) => {
          const { from, to } = tilePlace(index, tiles.length);
          const style = {
            "--fx": from[0], "--fy": from[1], "--turn": from[2], "--grow": from[3], "--tx": to[0], "--ty": to[1], "--late": index / tiles.length,
          } as CSSProperties;
          // eslint-disable-next-line @next/next/no-img-element -- a decorative copy of a signed photo the list names.
          return <img key={photo.id} src={photo.url ?? undefined} alt="" draggable={false} style={style} />;
        })}
        <ul aria-label="People in the album">
          {people.slice(0, FACES.length).map((person, index) => (
            <li key={person.key} style={{ "--face-x": `${FACES[index]![0]}%`, top: `${FACES[index]![1]}%` } as CSSProperties}>
              <span className="gatherPhotos__face" data-mine={person.mine || undefined} aria-hidden="true">{person.name.slice(0, 1).toUpperCase()}</span>
              <b>{person.name}</b>
              <i><span className="sr-only">Photos added: </span>{person.photos.length}</i>
            </li>
          ))}
        </ul>
      </div>
      {gathered || !tiles.length ? null : (
        <button
          type="button"
          className="gatherPhotos__hold"
          onPointerDown={(event) => { if (event.button === 0) { hold.current.started = performance.now(); move(1); } }}
          onPointerUp={release}
          onPointerLeave={release}
          onPointerCancel={release}
          onContextMenu={(event) => event.preventDefault()}
          onClick={(event) => { if (event.detail === 0) finish(); }}
        >
          <Images size={16} aria-hidden="true" />
          {photos.length === 1 ? "Hold to see the photo" : `Hold to see all ${photos.length} photos`}
        </button>
      )}
    </>
  );
}
