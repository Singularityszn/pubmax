"use client";

import { useState } from "react";
import { Dice5 } from "lucide-react";
import type * as maplibregl from "maplibre-gl";

import { floatingFailure, lazyPanel } from "@/components/map/lazyPanel";
import { budgetCeiling, readBudgetChoice } from "@/lib/budgetChoice";
import { ICON_SIZE } from "@/lib/iconScale";
import {
  nextPintRouletteSession,
  PINT_ROULETTE_START,
  pintRoulettePointFromVenue,
  pintRoulettePool,
  spinPintRoulette,
  type PintRouletteCandidate,
  type PintRouletteSession,
} from "@/lib/pintRoulette";
import type { Venue } from "@/lib/venues";

import "./pintRoulette.css";

const loadSheet = () => import("./PintRouletteSheet");
const PintRouletteSheet = lazyPanel(loadSheet, floatingFailure("Couldn't load this."));

/** The reel: up to eight other pubs off the wheel, twice round, then the pick. */
function reelNames(pool: readonly PintRouletteCandidate[], pickName: string): string[] {
  const others = pool.map((candidate) => candidate.point.name).filter((name) => name !== pickName);
  for (let index = others.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    [others[index], others[swap]] = [others[swap]!, others[index]!];
  }
  const lap = others.slice(0, 8);
  return [...lap, ...lap, pickName];
}

/**
 * Pint Roulette on the phone map: the dice beside Near me opens a sheet that
 * spins the wheel from the middle of the map (lib/pintRoulette.ts decides which
 * pubs may come up). Show me opens the pick like a tap on its pin.
 */
export default function PintRoulette({
  map,
  venues,
  onOpen,
  presentation = "sheet",
}: {
  map: maplibregl.Map;
  venues: readonly Venue[];
  onOpen: (venueId: string) => void;
  presentation?: "sheet" | "dialog";
}) {
  const [session, setSession] = useState<PintRouletteSession>(PINT_ROULETTE_START);
  const [reel, setReel] = useState<string[]>([]);
  const [cap, setCap] = useState<number | null>(null);
  const [open, setOpen] = useState(false);

  const spin = () => {
    if (session.phase === "spinning" || session.spinsLeft <= 0) return;
    const { lat, lng } = map.getCenter();
    const points = venues.map(pintRoulettePointFromVenue);
    const choice = readBudgetChoice();
    const fairPint = choice ? budgetCeiling(choice) : null;
    const excludeId = session.phase === "landed" ? session.pick.id : null;
    const pick = spinPintRoulette(lat, lng, points, [], { random: Math.random, priceCapGbp: fairPint, excludeId });
    setCap(fairPint);
    setReel(pick ? reelNames(pintRoulettePool(lat, lng, points, { priceCapGbp: fairPint }), pick.name) : []);
    setSession(nextPintRouletteSession(session, { type: "spin", pick }));
  };
  const land = () => setSession((current) => nextPintRouletteSession(current, { type: "land" }));

  return (
    <>
      <button
        type="button"
        className="pintRouletteDice"
        aria-label="Random pub"
        aria-haspopup="dialog"
        onPointerDown={() => void loadSheet().catch(() => {})}
        onClick={() => {
          setOpen(true);
          spin();
        }}
      >
        <Dice5 size={ICON_SIZE.control} aria-hidden="true" />
      </button>
      {open ? (
        <PintRouletteSheet
          presentation={presentation}
          session={session}
          reel={reel}
          cap={cap}
          onSpin={spin}
          onLand={land}
          onShow={(venueId) => {
            setOpen(false);
            onOpen(venueId);
          }}
          onClose={() => {
            land();
            setOpen(false);
          }}
        />
      ) : null}
    </>
  );
}
