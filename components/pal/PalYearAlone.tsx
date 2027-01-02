"use client";

import type { Route } from "next";
import Link from "next/link";

import MapDoorLink from "@/components/nav/MapDoorLink";
import PalYear from "@/components/pal/PalYear";
import { Button } from "@/components/ui/button";

const SIGN_IN = `/login?mode=signin&from=${encodeURIComponent("/pal#year-in-pints")}` as Route;

/** The Year in Pints for somebody with no Pal. The year is theirs, so it asks for no Pal first. */
export default function PalYearAlone({ settled, signedOut, onMeet }: {
  /** False until we know who is here and whether they have a Pal. */
  settled: boolean;
  signedOut: boolean;
  onMeet: () => void;
}) {
  return (
    <main id="main" className="palExperience palYearAlone">
      <h1>Year in Pints</h1>
      {settled ? (
        <>
          <PalYear readsAccount />
          <div className="palYearDoors">
            {signedOut
              ? <Button asChild shape="pill" variant="secondary"><Link<string> prefetch={false} href={SIGN_IN}>Sign in</Link></Button>
              : <Button type="button" shape="pill" variant="secondary" onClick={onMeet}>Set up Pub Pal</Button>}
            <MapDoorLink>Back to the map</MapDoorLink>
          </div>
        </>
      ) : <p role="status">Loading…</p>}
    </main>
  );
}
