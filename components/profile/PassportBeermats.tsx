"use client";

import Image from "next/image";
import Link from "next/link";
import type { Route } from "next";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { CITIES } from "@/lib/cities";
import { cityIdFromVenueId, isNationalBaseVenueId, venueCityPrefix } from "@/lib/cityVenueIds";
import { PLAN_MANUAL_ENTRY_HREF } from "@/lib/mapArrivalParams";
import { isNativeApp } from "@/lib/nativePlatform";
import { shareNativePostcard } from "@/lib/nativeShare";
import { planPubReturnPath } from "@/lib/planAccountGate";
import { readPlanPub } from "@/lib/planPubLookup";
import type { PassportVenue } from "@/lib/profilePassport";
import { discardBody } from "@/lib/responseBody";
import { scrollMotionBehavior } from "@/lib/scrollMotion";
import { shareOrDownloadImage } from "@/lib/shareImageFile";
import { venueAreaLabel } from "@/lib/venueDisplay";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import type { Venue } from "@/lib/venues";

import { printBeermat } from "./PassportBeermatArt";
import "./PassportBeermats.css";

async function prepare(venueId: string, signal: AbortSignal) {
  if (!/^venue-[a-z0-9_-]+$/i.test(venueId)) return null;
  const response = await fetch(`/api/venue/${encodeURIComponent(venueId)}`, {
    credentials: "omit", referrerPolicy: "no-referrer", signal,
  });
  if (response.status === 404) {
    discardBody(response);
    return null;
  }
  if (!response.ok) {
    discardBody(response);
    throw new Error("Pub lookup unavailable");
  }
  // A saved label can come from a private plan. Print only the public directory entry.
  const body: { venue?: Venue } = await response.json();
  const pub = readPlanPub(body);
  if (!pub?.name.trim() || !body.venue || !isPublicRankablePub(body.venue)) return null;
  const city = cityIdFromVenueId(pub.id);
  const locality = body.venue.locality?.trim();
  const borough = body.venue.primaryBorough?.trim();
  const specific = locality && !/^(?:london|greater london|unknown|n\/a)$/i.test(locality) && !/[0-9,]/.test(locality);
  const area = specific || borough
    ? venueAreaLabel({ locality: specific ? locality : null, primaryBorough: borough })
    : city ? CITIES[city].displayName : "";
  const unsupported = isNationalBaseVenueId(pub.id) || (!city && venueCityPrefix(pub.id));
  const plan = unsupported ? null : planPubReturnPath(`${PLAN_MANUAL_ENTRY_HREF}&via=pub`, {
    acceptedVenueId: pub.id, cityId: city ?? "london",
  }) as Route;
  const image = await printBeermat(pub.name, area, isNativeApp());
  return { name: pub.name, area, plan, ...image };
}

type Mat = NonNullable<Awaited<ReturnType<typeof prepare>>> & { url: string };

function SelectedMat({ venueId, compact }: { venueId: string; compact: boolean }) {
  const [mat, setMat] = useState<Mat | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [failure, setFailure] = useState<"missing" | "retry" | null>(null);
  const [message, setMessage] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    let url = "";
    void prepare(venueId, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      if (!result) return setFailure("missing");
      url = URL.createObjectURL(result.file);
      setMat({ ...result, url });
    }).catch(() => {
      if (!controller.signal.aborted) setFailure("retry");
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [venueId, attempt]);

  if (failure === "missing") return <p role="status">No public pub details for this beermat.</p>;
  if (failure) return (
    <div>
      <p role="status">Couldn’t make this beermat.</p>
      <Button type="button" variant="ghost" onClick={() => { setFailure(null); setAttempt(attempt + 1); }}>Try again</Button>
    </div>
  );
  if (!mat) return <p role="status">Making your beermat…</p>;

  async function share(selected: Mat) {
    try {
      if (selected.postcard) {
        const outcome = await shareNativePostcard(selected.postcard, selected.name);
        if (outcome !== "unavailable") {
          setMessage(outcome === "shared" ? "Share sheet opened." : "");
          return;
        }
      }
      const result = await shareOrDownloadImage(selected.file, selected.name);
      setMessage(result === "saved" ? "Check your downloads or sharing app." : "");
    } catch {
      setMessage("Couldn’t save the image. Try again.");
    }
  }

  return (
    <>
      <Image
        unoptimized src={mat.url} width={1280} height={1280} alt={`Illustrated beermat for ${mat.name}`}
        onLoad={compact ? ({ currentTarget }) => {
          currentTarget.parentElement?.scrollIntoView({ block: "nearest", behavior: scrollMotionBehavior() });
        } : undefined}
      />
      <div className="passportMatActions">
        {compact ? null : (
          <>
            <strong aria-live="polite">{[mat.name, mat.area].filter(Boolean).join(" · ")}</strong>
            <p className="passportQuiet">The image shows just this pub, without your name or list.</p>
          </>
        )}
        <Button type="button" variant="secondary" onClick={() => void share(mat)}>Save or share</Button>
        {mat.plan ? (
          <Button asChild variant="ghost"><Link<string> prefetch={false} href={mat.plan}>Start a plan here</Link></Button>
        ) : null}
        {message ? <p role="status">{message}</p> : null}
      </div>
    </>
  );
}

export default function PassportBeermats({ venues, compact }: { venues: readonly PassportVenue[]; compact: boolean }) {
  const [selected, setSelected] = useState("");
  const current = venues.find((venue) => venue.venueId === selected) ?? venues[0];
  if (!current) return null;
  return (
    <div className="passportMats" data-compact={compact || undefined}>
      {venues.length > 1 ? (
        <label>
          Pub
          <select value={current.venueId} onChange={(event) => setSelected(event.target.value)}>
            {venues.map(({ venueId, venueName }, index) => (
              <option key={venueId} value={venueId}>{index + 1}. {venueName || "Unnamed pub"}</option>
            ))}
          </select>
        </label>
      ) : null}
      <SelectedMat key={current.venueId} venueId={current.venueId} compact={compact} />
    </div>
  );
}
