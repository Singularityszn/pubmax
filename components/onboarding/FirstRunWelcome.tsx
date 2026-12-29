"use client";

import type { Route } from "next";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ICON_SIZE } from "@/lib/iconScale";
import { ArrowUpRight, ChevronRight, LocateFixed, MapPin, Navigation, Search, X } from "lucide-react";

import PubmaxxWordmark from "@/components/brand/PubmaxxWordmark";
import { Button } from "@/components/ui/button";
import { rememberFirstRunJoin } from "@/lib/firstRunJoin";
import { londonCollageSrc, londonCollageSrcSet, type LondonCollagePhoto } from "@/lib/landingLondonCollage";
import { NIGHT_PATCHES } from "@/lib/nightPatches";
import { LOCATION_PRIMER } from "@/lib/onboardingFlow";
import { WELCOME_PHOTOS, WELCOME_PHOTO_SIZES, welcomePhoto, type WelcomePub } from "@/lib/onboardingWelcome";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import { useFocusTrap } from "@/lib/useFocusTrap";

export type LocateState = "idle" | "requesting" | "denied" | "unavailable" | "outside";

const LOCATE_NOTE: Record<Exclude<LocateState, "idle" | "requesting">, string> = {
  denied: "No location, no problem. Pick where you're drinking.",
  unavailable: "We couldn't find you just now. Pick where you're drinking.",
  outside: "We don't list prices where you are yet. Choose a London area.",
};

const AREA_STRIP = ["southwark-shard", "leadenhall-boxhall", "thames-st-pauls"];

function Photo({ photo, sizes, alt, eager = false }: {
  photo: LondonCollagePhoto;
  sizes: string;
  alt: string;
  eager?: boolean;
}) {
  return (
    <picture>
      <source type="image/avif" srcSet={londonCollageSrcSet(photo, "avif")} sizes={sizes} />
      <source type="image/webp" srcSet={londonCollageSrcSet(photo, "webp")} sizes={sizes} />
      <img
        src={londonCollageSrc(photo, 640, "webp")}
        alt={alt}
        width={photo.width}
        height={photo.height}
        decoding="async"
        loading={eager ? "eager" : "lazy"}
        fetchPriority={eager ? "high" : "auto"}
        style={{ backgroundImage: `url(${photo.blurDataUrl})` }}
      />
    </picture>
  );
}

function PubCard({ pub }: { pub: WelcomePub }) {
  const photo = welcomePhoto(pub.photoId);
  if (!photo) return null;
  return (
    <figure className="firstRunPubCard">
      <Photo photo={photo} sizes="340px" alt={photo.alt} eager />
      <figcaption>
        <strong>{pub.name}</strong>
        <span>{pub.price}</span>
      </figcaption>
    </figure>
  );
}

export default function FirstRunWelcome({
  areasOpen,
  locateState,
  pub,
  joinHref,
  onLocate,
  onOpenAreas,
  onCloseAreas,
  onPickPatch,
  onSkip,
}: {
  areasOpen: boolean;
  locateState: LocateState;
  pub: WelcomePub | null;
  /** Null for a signed-in reader, who has nothing to join. */
  joinHref: Route | null;
  onLocate: () => void;
  onOpenAreas: () => void;
  onCloseAreas: () => void;
  onPickPatch: (id: string) => void;
  onSkip: () => void;
}) {
  const [index, setIndex] = useState(0);
  const photo = WELCOME_PHOTOS[index % WELCOME_PHOTOS.length]!;
  const chooseArea = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(areasOpen);
  useEffect(() => {
    if (wasOpen.current && !areasOpen) chooseArea.current?.focus({ preventScroll: true });
    wasOpen.current = areasOpen;
  }, [areasOpen]);
  const showNext = () => setIndex((current) => (current + 1) % WELCOME_PHOTOS.length);

  return (
    <main id="main" className="firstRunWelcome" data-stage={areasOpen ? "location" : "london"}>
      <div className="firstRunWelcomeScreen">
        <div className="firstRunWelcomePhoto" onClick={showNext}>
          <Photo key={photo.id} photo={photo} sizes={WELCOME_PHOTO_SIZES} alt={photo.alt} eager />
        </div>

        <header className="firstRunWelcomeBar">
          <PubmaxxWordmark className="firstRunWelcomeBrand" />
          <button type="button" className="firstRunWelcomeSkip" onClick={onSkip}>Skip</button>
          {joinHref ? (
            <Link<string> className="firstRunWelcomeGlass" href={joinHref} prefetch={false} onClick={rememberFirstRunJoin}>
              Join free <ArrowUpRight size={16} aria-hidden="true" />
            </Link>
          ) : null}
        </header>

        <button type="button" className="firstRunWelcomeGlass firstRunWelcomePlace" onClick={showNext}>
          <MapPin size={ICON_SIZE.inline} aria-hidden="true" />
          <span aria-live="polite">{photo.caption}</span>
          <span className="firstRunWelcomeDots" aria-hidden="true">
            {WELCOME_PHOTOS.map(({ id }) => <i key={id} data-current={id === photo.id || undefined} />)}
          </span>
          <span className="sr-only">Show the next London photo</span>
        </button>

        <section className="firstRunWelcomePitch">
          <div className="firstRunWelcomeTitle">
            <h1>Fancy a&nbsp;pint<span>?</span></h1>
            {pub ? <PubCard pub={pub} /> : null}
          </div>
          <p className="firstRunWelcomeLede">Check prices, find a London pub and get your mates there.</p>
          <div className="firstRunWelcomeActions">
            <Button type="button" variant="primary" size="large" shape="pill" onClick={onLocate}>
              <Navigation size={ICON_SIZE.inline} aria-hidden="true" /> Find pubs near me
            </Button>
            <button type="button" className="firstRunWelcomeQuiet" ref={chooseArea} onClick={onOpenAreas}>
              <Search size={ICON_SIZE.inline} aria-hidden="true" /> Choose an area
            </button>
          </div>
          <p className="firstRunWelcomePrivacy">{LOCATION_PRIMER.promise}</p>
        </section>
      </div>

      {areasOpen ? (
        <AreaSheet state={locateState} onLocate={onLocate} onClose={onCloseAreas} onPickPatch={onPickPatch} />
      ) : null}
    </main>
  );
}

function AreaSheet({ state, onLocate, onClose, onPickPatch }: {
  state: LocateState;
  onLocate: () => void;
  onClose: () => void;
  onPickPatch: (id: string) => void;
}) {
  const sheet = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const requesting = state === "requesting";
  useFocusTrap(true, sheet);
  useDismissOnEscape(true, onClose, sheet);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);

  return (
    <div
      className="firstRunAreaLayer"
      // The second tap of a double tap on "Choose an area" lands here, on the backdrop or a button.
      onClickCapture={(event) => { if (event.detail > 1) event.stopPropagation(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <section ref={sheet} className="firstRunAreaSheet" role="dialog" aria-modal="true" aria-labelledby="firstRunAreaTitle">
        <header>
          <h1 id="firstRunAreaTitle" ref={heading} tabIndex={-1}>Where in London?</h1>
          <button type="button" className="firstRunAreaClose" aria-label="Close" onClick={onClose}>
            <X size={20} aria-hidden="true" />
          </button>
        </header>
        <div className="firstRunAreaBody">
          <p className="firstRunAreaLede">Choose a starting point for the walk.</p>
          {state !== "idle" && !requesting ? <p className="firstRunAreaNote" role="status">{LOCATE_NOTE[state]}</p> : null}
          <div className="firstRunAreaStrip" aria-hidden="true">
            {AREA_STRIP.map((id) => {
              const photo = welcomePhoto(id);
              return photo ? <Photo key={id} photo={photo} sizes="140px" alt="" eager /> : null;
            })}
          </div>
          <ul aria-label="London areas">
            {NIGHT_PATCHES.map((patch) => (
              <li key={patch.id}>
                <button type="button" onClick={() => onPickPatch(patch.id)}>
                  <MapPin size={ICON_SIZE.inline} aria-hidden="true" />
                  <span><strong>{patch.label}</strong> <small>Explore from here</small></span>
                  <ChevronRight size={ICON_SIZE.inline} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>
        <footer>
          <Button type="button" variant="secondary" size="large" shape="pill" disabled={requesting} onClick={onLocate}>
            <LocateFixed size={ICON_SIZE.inline} aria-hidden="true" /> {requesting ? "Finding your location…" : "Use my location"}
          </Button>
          <p className="firstRunAreaPrivacy">{LOCATION_PRIMER.privacy}</p>
        </footer>
      </section>
    </div>
  );
}
