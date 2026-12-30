import Link from "next/link";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth/authContext";
import { authedActionFetch } from "@/lib/authedFetch";
import { canonicalBundledVenueId } from "@/lib/bundledVenueAliases";
import { localClock, openStateAtClock, type WeeklyOpeningHours } from "@/lib/busyness";
import { comparableVenuePint } from "@/lib/comparableVenuePint";
import { calculateCrawlCost, parsePriceToPence, parseWholeNumber } from "@/lib/crawlCostCalculator";
import type { DiaryEntryDTO } from "@/lib/diary";
import { formatGbp, formatPence } from "@/lib/formatGbp";
import type { GroupPrefsOverlap } from "@/lib/groupPrefs";
import type { PlanStopListedPint } from "@/lib/planStopDrinkPrice";
import { buildPriceEvidence, openingHoursAreFresh } from "@/lib/planRouteEvidence";
import { minutesUntilClose } from "@/lib/lastOrders";
import { meetingChoices } from "@/lib/outingPlaces";
import { buildPalTaste } from "@/lib/palTaste";
import { buildPalTasteFit, tasteFitScore, type PalTasteFit } from "@/lib/palTasteFit";
import { palTasteAllowed, type PubPal } from "@/lib/pubPal";
import { discardBody } from "@/lib/responseBody";
import { fetchSavedForHandle } from "@/lib/savedPubs";
import { useLiveClock } from "@/lib/useLiveClock";
import { isKnownStepFree } from "@/lib/venueAccessibility";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { venueMapUrl } from "@/lib/venueMapUrl";
import type { Venue } from "@/lib/venues";

type Taste = { kind: "off" | "empty" | "unavailable" } | { kind: "read"; fit: PalTasteFit };

async function readTaste(owner: string, handle: string, signal: AbortSignal): Promise<Taste> {
  const read = async (url: string) => {
    const response = await authedActionFetch(url, { cache: "no-store", signal }, { requiresIdentity: true });
    if (!response.ok) {
      discardBody(response);
      throw new Error("Taste unavailable");
    }
    return response.json();
  };
  const { pal } = await read("/api/pub-pal") as { pal: PubPal | null };
  if (pal !== null && (pal?.ownerId !== owner || !pal.proposalPreferences)) return { kind: "unavailable" };
  if (!palTasteAllowed(pal?.proposalPreferences)) return { kind: "off" };
  const [result, saved] = await Promise.all([read("/api/diary?tags=0"), fetchSavedForHandle(handle, signal)]);
  const diary: DiaryEntryDTO[] = result.entries;
  if (!saved || result.status !== "ready" || !Array.isArray(diary) || diary.some((entry) => entry.ownerUserId !== owner)) {
    return { kind: "unavailable" };
  }
  const input = {
    diary: diary.map(({ venueId, venueName, visitedOn, rating, usualDrink }) => ({ venueId, venueName, visitedOn, rating, usualDrink })),
    saved, drops: [], placeOf: () => null,
  };
  const fit = buildPalTasteFit(buildPalTaste(input), input, canonicalBundledVenueId);
  return fit ? { kind: "read", fit } : { kind: "empty" };
}

function useMeetingTaste(enabled: boolean) {
  const { user, handle, accountRevision } = useAuth();
  const id = user?.id;
  const [attempt, setAttempt] = useState(0);
  const key = `${id}:${accountRevision}:${handle}:${attempt}`;
  const [answer, setAnswer] = useState<{ key: string; taste: Taste }>();
  useEffect(() => {
    if (!enabled || !id || !handle) return;
    const controller = new AbortController();
    const check = () => setAttempt((n) => n + 1);
    const resume = () => { if (!document.hidden) check(); };
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pageshow", resume);
    void readTaste(id, handle, AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]))
      .catch((): Taste => ({ kind: "unavailable" }))
      .then((taste) => { if (!controller.signal.aborted) setAnswer({ key, taste }); });
    return () => {
      controller.abort();
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pageshow", resume);
    };
  }, [enabled, handle, id, key]);
  return { available: !!id && !!handle, taste: enabled && answer?.key === key ? answer.taste : null, retry: () => setAttempt((n) => n + 1) };
}

export type MeetingCandidate = {
  id: string; name: string; venue: Venue; listedPint?: PlanStopListedPint; journeys: number[]; source: "route" | "walk-estimate";
};

type Needs = GroupPrefsOverlap["hardConstraints"];

function weeklyHours(hours: WeeklyOpeningHours, arrival: Date) {
  const clock = localClock(arrival, "Europe/London");
  const state = openStateAtClock(clock, hours);
  if (state !== true) return { state };
  const ends = [clock.weekday, (clock.weekday + 6) % 7].flatMap((day) =>
    (hours[day] ?? []).filter((window) => openStateAtClock(clock, { [day]: [window] }) === true)
      .map((window) => window.closes));
  const end = ends.length === 1 ? ends[0] : undefined;
  return { state, closesAt: end && /^(?:[01]?\d|2[0-3]):[0-5]\d$/.test(end) ? end : undefined };
}

function arrivalHours(venue: Venue, arrival: Date, now: number) {
  if (venue.openingHours) return weeklyHours(venue.openingHours, arrival);
  const osm = venue.osmFacts;
  const fresh = openingHoursAreFresh(osm?.hoursCheckDate ?? osm?.readOn, now);
  const closing = minutesUntilClose(fresh ? osm?.openingHours : null, arrival);
  return { state: closing.state, closesAt: closing.state === "open" ? closing.closesAt : undefined };
}

function knownPint({ venue, listedPint }: MeetingCandidate, now: number) {
  const price = comparableVenuePint(venue, null, false, now);
  if (price !== null || !listedPint) return price;
  const evidence = buildPriceEvidence({
    pence: listedPint.pence, label: listedPint.sourceLabel, url: listedPint.sourceUrl, observedAt: listedPint.observedAt, now,
  });
  return evidence.pence === null ? null : evidence.pence / 100;
}

function candidateFacts(row: MeetingCandidate, needs: Needs, fit: PalTasteFit | null, now: number, budget: string, people: string) {
  const { id, name, venue, journeys, source } = row;
  const price = knownPint(row, now);
  const stepFree = isKnownStepFree(venue);
  const zeroProof = venue.amenityStatus?.nonAlcoholic === "known-true";
  const arrival = new Date(now + Math.max(...journeys) * 60_000);
  const { state, closesAt } = arrivalHours(venue, arrival, now);
  const open = isPublicRankablePub({ id, name, kind: venue.kind }) && state !== "closed" && state !== false;
  const cost = price !== null && budget ? calculateCrawlCost({
    people: parseWholeNumber(people), pricePence: Math.round(price * 100), drinksPerStop: 1, stops: 1,
  }) : null;
  const meetsRound = !budget || (cost?.ok && cost.roundPence <= parsePriceToPence(budget));
  const taste = fit && tasteFitScore({
    id, pintPrice: price, cheapestPint: price !== null ? venue.cheapestPint : undefined,
    budgetAsked: !!budget || needs.budgetBand === "under6",
  }, fit);
  const reasons = [
    price !== null ? `${formatGbp(price)} a pint` : "Pint price unknown",
    cost?.ok && `${formatPence(cost.roundPence)} for ${people} pints`,
    stepFree && "Step-free entry", zeroProof && "Alcohol-free options",
    state === "unknown" ? "Hours unknown" : closesAt ? `Listed until ${closesAt}` : "Listed open on arrival",
    taste?.reason,
  ].filter(Boolean);
  return {
    id, name, journeys, source, open: !!(open && meetsRound), stepFree, zeroProof, withinBudget: price !== null && price < 6,
    preference: taste?.score, reasons,
  };
}

export default function MeetingPicks({ candidates, needs, count, retryPrefs, nearby = false }: {
  nearby?: boolean;
  candidates: MeetingCandidate[]; needs: Needs | null; count: number; retryPrefs: () => void;
}) {
  const { user, accountRevision } = useAuth();
  const account = `${user?.id}:${accountRevision}`;
  return <AccountPicks key={account} candidates={candidates} needs={needs} count={count} retryPrefs={retryPrefs} nearby={nearby} />;
}

function AccountPicks({ candidates, needs, count, retryPrefs, nearby }: Parameters<typeof MeetingPicks>[0]) {
  const [enabled, setEnabled] = useState(false);
  const { available, taste, retry } = useMeetingTaste(enabled);
  const [budget, setBudget] = useState("");
  const [people, setPeople] = useState("");
  const [initial] = useState(() => Date.now());
  const now = useLiveClock(60_000)?.getTime() ?? initial;
  const fit = taste?.kind === "read" ? taste.fit : null;
  const facts = needs ? candidates.map((row) => candidateFacts(row, needs, fit, now, budget, people)) : [];
  const choices = needs ? meetingChoices(facts, needs, fit ? { kind: "read", venueIds: fit.visited } : { kind: "off" }, count) : [];
  const hasRoutes = choices.some((pick) => pick.source === "route");
  const picks = choices.filter((pick) => !hasRoutes || pick.source === "route");
  const byId = new Map(facts.map((row) => [row.id, row]));
  if (nearby && fit) picks.sort((a, b) => (byId.get(b.id)?.preference ?? 0) - (byId.get(a.id)?.preference ?? 0));
  const invalid = budget && (!(parsePriceToPence(budget) > 0) || !(parseWholeNumber(people) > 0 && parseWholeNumber(people) <= 40));
  return <>
    <strong>Best fit for the group</strong>
    <div className={nearby ? "myPlacesLinks" : "matchGroupPrefs__actions"}>
      <label>Round limit (£) <input size={5} inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} /></label>
      {budget && <label>People <input size={3} inputMode="numeric" value={people} onChange={(e) => setPeople(e.target.value)} /></label>}
    </div>
    {available && <label><input type="checkbox" checked={enabled} onChange={() => { retry(); setEnabled(!enabled); }} /> Use my Pal taste{nearby ? "" : " for close calls"}</label>}
    {enabled && available && <p role="status">
      {!taste ? "Checking your Pal settings." : taste.kind === "off" ? <>Taste is off. <Link prefetch={false} href="/pal">Pal settings</Link></>
        : taste.kind === "unavailable" ? <>Using group picks only. <button type="button" onClick={retry}>Retry taste</button></>
        : taste.kind === "empty" ? "No personal history yet. Using group picks only." : "Only you see your taste matches."}
    </p>}
    {!needs ? <p role="status">Waiting for group picks. <button type="button" onClick={retryPrefs}>Check again</button></p>
      : invalid ? <p role="status">Enter a round limit and 1 to 40 people. Allow one pint each.</p>
      : !picks.length ? <p role="status">We don&apos;t know enough about any pub to match all your picks. Check prices, access and hours on the map.</p>
      : <>
        <p className="matchGroupPrefs__intro">{nearby ? "Estimated walk from the area centre if you leave now." : "The shortest trip for the furthest traveller comes first."} {hasRoutes ? "Only complete routes count." : !nearby && "Based on walking estimates."}</p>
        <ol aria-label="Suggested meeting pubs">
          {picks.map((pick) => {
            const row = byId.get(pick.id)!;
            return <li key={row.id}>
              <Link<string> prefetch={false} href={venueMapUrl(row.id)}>{row.name}</Link>
              {" · "}{pick.longestMinutes} min{nearby ? " walk" : " longest trip"} · {row.reasons.join(" · ")}
            </li>;
          })}
        </ol>
      </>}
  </>;
}
