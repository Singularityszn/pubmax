"use client";

import Link from "next/link";
import { ArrowLeftRight, Ellipsis, X } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";

import type { DraftStop } from "@/components/plan/PlanComposer";
import { useStopGestures } from "@/components/plan/useStopGestures";
import { stopZoneEstimate, type StopZoneEstimate } from "@/components/plan/usePlanPriceAbsence";
import { categoryLabel } from "@/lib/drinks";
import { formatPence } from "@/lib/formatGbp";
import { haversineKm } from "@/lib/haversine";
import { UNRESOLVED_ACCEPTED_STOP_LABEL } from "@/lib/planComposerHandoff";
import { matchingPlanPintPriceEvidence, planStopListedPintFallback } from "@/lib/planPintPrice";
import { priceBand, priceBandAreaForVenue, priceBandClass } from "@/lib/priceBand";
import { priceStandingLabel } from "@/lib/priceTier";
import { legMinutes } from "@/lib/routeLegs";
import {
  walkLabel,
  walkMinutesBetween,
  type MeasuredLegMinutes,
} from "@/lib/planRouteView";
import type { PlanVenueOption } from "@/lib/planVenueOptions";
import { venueMapUrl } from "@/lib/venueMapUrl";
import type { ZonePintIndex } from "@/lib/zones";

type StopPrice = {
  text: string;
  bandClass: string;
  pence: number;
  estimated: boolean;
  pint: boolean;
};

function stampFor(
  stop: DraftStop,
  venue: PlanVenueOption | undefined,
  estimate: StopZoneEstimate,
  allowPintPrices: boolean,
): StopPrice | null {
  const drink = stop.selectedDrinkPriceEvidence;
  if (drink) return { text: formatPence(drink.pence), bandClass: "", pence: drink.pence, estimated: false, pint: false };
  const pence = stop.estimatedPintPricePence;
  if (typeof pence !== "number" || pence <= 0) {
    if (estimate) return { ...estimate.stamp, pence: estimate.pence, estimated: true, pint: true };
    const listed = allowPintPrices ? planStopListedPintFallback(stop, venue, false) : null;
    return listed ? {
      text: formatPence(listed.pence),
      bandClass: priceBandClass(priceBand(listed.pence / 100, priceBandAreaForVenue(stop.venueId))),
      pence: listed.pence,
      estimated: false,
      pint: true,
    } : null;
  }
  const evidence = matchingPlanPintPriceEvidence(stop.venueId, pence, stop.priceKind, stop.pintPriceEvidence);
  const pint = evidence?.serving === "pint";
  const band = pint ? priceBand(pence / 100, priceBandAreaForVenue(stop.venueId)) : null;
  const figure = formatPence(pence);
  const estimated = stop.priceKind === "estimated";
  return { text: estimated ? `est. ${figure}` : figure, bandClass: priceBandClass(band), pence, estimated, pint };
}

function crawlCost(prices: readonly (StopPrice | null)[]): string | null {
  if (prices.length === 0 || prices.some((price) => price === null)) return null;
  const total = prices.reduce((pence, price) => pence + (price?.pence ?? 0), 0);
  const about = prices.some((price) => price?.estimated) ? "About " : "";
  const drinks = prices.every((price) => price?.pint) ? "pints" : "drinks";
  return `${about}${formatPence(total)} each for ${drinks}`;
}

/**
 * The keys a card answers and the sentence that says so. A card moves only
 * within the stops below a locked first stop, and only while there is another
 * stop to trade places with.
 */
function stopKeyHints(
  index: number,
  lowest: number,
  count: number,
  canDelete: boolean,
): { shortcuts: string; howTo: string } {
  const movable = index >= lowest && count - lowest > 1;
  const shortcuts = [
    movable && index > lowest ? "Alt+ArrowUp" : null,
    movable && index < count - 1 ? "Alt+ArrowDown" : null,
    canDelete ? "Delete Backspace" : null,
  ].filter(Boolean).join(" ");
  const howTo = [
    movable ? "Press and hold to drag to a new place. Alt and the arrow keys move it." : null,
    canDelete ? "Delete removes it." : null,
  ].filter(Boolean).join(" ");
  return { shortcuts, howTo };
}

type FinderOption = { value: string; venue: PlanVenueOption };
const NO_MISSING_PRICES: ReadonlySet<string> = new Set();

function placeOf(venue: PlanVenueOption): string | undefined {
  return venue.address ?? venue.locality ?? venue.borough;
}

function straightWalkMinutes(from?: PlanVenueOption, to?: PlanVenueOption): number | null {
  if (from?.lat === undefined || from.lng === undefined || to?.lat === undefined || to.lng === undefined) return null;
  const minutes = legMinutes(haversineKm([from.lng, from.lat], [to.lng, to.lat]));
  return minutes > 0 ? minutes : null;
}

function crawlWalkSummary(legs: readonly ({ minutes: number; straight: boolean } | null)[]): string | null {
  if (legs.length === 0) return null;
  let minutes = 0;
  let straight = false;
  for (const leg of legs) {
    if (!leg) return null;
    minutes += leg.minutes;
    straight ||= leg.straight;
  }
  return straight ? `About ${walkLabel(minutes)} · includes straight-line estimates` : walkLabel(minutes);
}

function counted(values: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const value of values) {
    const key = value.toLocaleLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/**
 * One datalist option per pub, and no two alike. A name that more than one pub
 * carries is told apart by where it is, and pubs that share both are numbered,
 * so choosing an option picks that pub and no other.
 */
function finderOptions(venues: readonly PlanVenueOption[]): FinderOption[] {
  const names = counted(venues.map((venue) => venue.name));
  const placed = venues.map((venue) => {
    const place = placeOf(venue);
    return (names.get(venue.name.toLocaleLowerCase()) ?? 0) > 1 && place ? `${venue.name}, ${place}` : venue.name;
  });
  const labels = counted(placed);
  const seen = new Map<string, number>();
  return venues.map((venue, index) => {
    const label = placed[index]!;
    const key = label.toLocaleLowerCase();
    if ((labels.get(key) ?? 0) < 2) return { venue, value: label };
    const ordinal = (seen.get(key) ?? 0) + 1;
    seen.set(key, ordinal);
    return { venue, value: `${label} (${ordinal})` };
  });
}

/**
 * The pub finder an added stop shows until a pub is chosen. Typing only types:
 * a pub is chosen from the list, or by Enter on a name that is one pub's alone,
 * so a name that begins a longer one can be typed past.
 */
function StopFinder({
  label,
  byValue,
  onPick,
}: {
  label: string;
  byValue: ReadonlyMap<string, PlanVenueOption>;
  onPick: (venue: PlanVenueOption) => void;
}) {
  const [text, setText] = useState("");
  const choose = (value: string) => {
    const match = byValue.get(value.trim().toLocaleLowerCase());
    if (match) onPick(match);
  };
  return (
    <input
      className="planStop__find"
      type="text"
      list="plan-venue-options"
      autoComplete="off"
      value={text}
      aria-label={label}
      placeholder="Find a pub"
      onChange={(event) => {
        setText(event.target.value);
        const { inputType } = event.nativeEvent as InputEvent;
        if (!inputType || inputType === "insertReplacementText") choose(event.target.value);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        choose(text);
      }}
    />
  );
}

export type PlanStopListProps = {
  stops: readonly DraftStop[];
  publicPriceAbsent?: ReadonlySet<string>;
  areaName?: string | null;
  heldVenueId?: string | null;
  ownCrawl?: boolean;
  onManualSwap?: (key: number) => void;
  measured: MeasuredLegMinutes;
  venues: readonly PlanVenueOption[];
  /** The fare-zone medians, or null when the plan is not priced in pints. */
  zoneIndex?: ZonePintIndex | null;
  allowPintPrices: boolean;
  canAdd?: boolean;
  /** Counts up each time a new route arrives, so the cards cross-fade to it. */
  refreshKey: number;
  removable: boolean;
  swapLabel?: (stop: DraftStop, index: number) => string;
  swapDisabled?: (stop: DraftStop, index: number) => boolean;
  removeLabel?: (stop: DraftStop, index: number) => string;
  removeDisabled?: (stop: DraftStop, index: number) => boolean;
  onSwap?: (key: number) => void;
  onRemove: (key: number) => void;
  onPick?: (key: number, venue: PlanVenueOption) => void;
  onReorder: (from: number, to: number) => void;
  onAdd?: () => void;
};

/**
 * The route as a route: one card per Stop with the walk between them. A Stop is
 * a venue record, never a string, so there is no name field to type into. A
 * Stop that has no venue yet (one the reader just added) shows a pub finder in
 * its place, and turns into a card the moment a pub is chosen.
 */
export default function PlanStopList({
  stops,
  publicPriceAbsent = NO_MISSING_PRICES,
  areaName = null,
  heldVenueId = null,
  ownCrawl = false,
  onManualSwap,
  measured,
  venues,
  zoneIndex = null,
  allowPintPrices,
  canAdd = false,
  refreshKey,
  removable,
  swapLabel,
  swapDisabled,
  removeLabel,
  removeDisabled = () => false,
  onSwap,
  onRemove,
  onPick,
  onReorder,
  onAdd,
}: PlanStopListProps) {
  const [revealedKey, setRevealedKey] = useState<number | null>(null);
  const [revealedOn, setRevealedOn] = useState(refreshKey);
  if (revealedOn !== refreshKey) {
    setRevealedOn(refreshKey);
    setRevealedKey(null);
  }
  const keys = useMemo(() => stops.map((stop) => stop.key), [stops]);
  const firstLocked = Boolean(heldVenueId) && stops[0]?.venueId === heldVenueId;
  const isCard = (stop: DraftStop, index: number) => Boolean(
    stop.venueId.trim() && (stop.venueName.trim() || (index === 0 && stop.venueId === heldVenueId)),
  );
  const swipeable = (index: number) => {
    const stop = stops[index];
    return Boolean(!ownCrawl && stop && removable && isCard(stop, index) && !removeDisabled(stop, index));
  };
  if (revealedKey !== null && !stops.some((stop, index) => stop.key === revealedKey && swipeable(index))) {
    setRevealedKey(null);
  }
  const listRef = useRef<HTMLOListElement | null>(null);
  const gestures = useStopGestures({
    list: listRef,
    onReorder,
    revealedKey,
    keys,
    onReveal: setRevealedKey,
    firstLocked,
    swipeable,
    refreshKey,
  });
  const options = useMemo(() => ownCrawl ? [] : finderOptions(venues), [ownCrawl, venues]);
  const venueById = useMemo(() => new Map(venues.map((venue) => [venue.id, venue])), [venues]);
  const byValue = useMemo(
    () => new Map(options.map((option) => [option.value.toLocaleLowerCase(), option.venue])),
    [options],
  );
  // A card the keyboard moved or removed leaves the page or moves in it, which
  // drops focus to the document. Focus goes back to that card, or to the
  // neighbour that takes a removed card's place.
  const focusAfter = useRef<number | null>(null);
  useLayoutEffect(() => {
    const key = focusAfter.current;
    if (key === null) return;
    focusAfter.current = null;
    listRef.current
      ?.querySelector(`[data-stop-key="${key}"]`)
      ?.querySelector<HTMLElement>(".planStop__open, .planStop__find")
      ?.focus();
  }, [stops]);
  const remove = (index: number, byKeyboard: boolean) => {
    const key = stops[index]?.key;
    if (key === undefined) return;
    focusAfter.current = byKeyboard ? (stops[index + 1] ?? stops[index - 1])?.key ?? null : null;
    if (revealedKey === key) setRevealedKey(null);
    onRemove(key);
  };
  const lowest = firstLocked ? 1 : 0;
  const showSwipeRemove = removable && !ownCrawl;
  const prices = stops.map((stop) => {
    const venue = venueById.get(stop.venueId);
    const estimate = publicPriceAbsent.has(stop.venueId) ? stopZoneEstimate(stop, venue, zoneIndex) : null;
    return stampFor(stop, venue, estimate, allowPintPrices);
  });
  const legs = stops.slice(1).map((stop, previousIndex) => {
    const previous = stops[previousIndex]!;
    if (!isCard(previous, previousIndex) || !isCard(stop, previousIndex + 1)) return null;
    const minutes = walkMinutesBetween(previous, stop, measured);
    if (minutes !== null) return { minutes, straight: false };
    const straight = ownCrawl ? straightWalkMinutes(venueById.get(previous.venueId), venueById.get(stop.venueId)) : null;
    return straight === null ? null : { minutes: straight, straight: true };
  });
  const walking = ownCrawl ? crawlWalkSummary(legs) : null;
  const cost = ownCrawl ? crawlCost(prices) : null;

  return (
    <div className="planStops">
      {ownCrawl && stops.length > 0 ? (
        <p className="planOwnCrawl__summary" role="status">
          {[
            stops.length === 1 ? "1 pub" : `${stops.length} pubs`,
            cost,
            walking,
          ].filter(Boolean).join(" · ")}
        </p>
      ) : null}
      <ol
        ref={listRef}
        key={refreshKey}
        className="planStops__list"
        data-fresh={refreshKey > 0 ? "true" : undefined}
        aria-label="Stops, in walking order"
      >
        {stops.map((stop, index) => {
          const resolved = isCard(stop, index);
          const leg = legs[index - 1];
          const venue = venueById.get(stop.venueId);
          const walk = leg ? walkLabel(leg.minutes) : null;
          const longWalk = (leg?.minutes ?? 0) > 30;
          const shownStamp = prices[index];
          const meta = stop.selectedDrinkPriceEvidence
            ? categoryLabel(stop.selectedDrinkPriceEvidence.category)
            : (stop.reason ? areaName : null) ?? venue?.borough ?? venue?.address;
          const lifted = gestures.liftedIndex === index;
          const canDelete = removable && !removeDisabled(stop, index);
          const { shortcuts, howTo } = stopKeyHints(index, lowest, stops.length, canDelete);
          return (
            <li
              key={stop.key}
              ref={gestures.itemRef(index)}
              className="planComposer__stop planStop"
              data-stop-key={stop.key}
              data-lifted={lifted ? "true" : undefined}
              data-revealed={revealedKey === stop.key ? "true" : undefined}
            >
              {index > 0 ? (
                <div className="planStop__walk" aria-hidden={walk === null ? true : undefined}>
                  <span className="planStop__walkLine" aria-hidden="true" />
                  {walk ? <span className="planStop__walkLabel">
                    {leg?.straight ? `About ${walk} · straight line` : walk}
                    {longWalk ? <strong className="planStop__walkWarning">Long walk. Check transport.</strong> : null}
                  </span> : null}
                </div>
              ) : null}
              {resolved ? (
                <div className="planStop__card">
                  <div
                    className="planStop__surface"
                    onPointerDown={gestures.onPointerDown(index)}
                    onPointerMove={gestures.onPointerMove}
                    onClickCapture={gestures.onClickCapture(index)}
                    onContextMenu={gestures.onContextMenu}
                    onKeyDown={(event) => {
                      if (!(event.target as HTMLElement).closest(".planStop__open")) return;
                      gestures.onKeyDown(index, stops.length)(event);
                      if (event.defaultPrevented) {
                        focusAfter.current = stop.key;
                        return;
                      }
                      if ((event.key === "Delete" || event.key === "Backspace") && canDelete) {
                        event.preventDefault();
                        remove(index, true);
                      }
                    }}
                  >
                    <span className="planStop__badge" aria-hidden="true">{index + 1}</span>
                    <div className="planStop__main">
                      <div className="planStop__body">
                        <Link<string>
                          className="planStop__open"
                          href={venueMapUrl(stop.venueId)}
                          prefetch={false}
                          draggable={false}
                          aria-keyshortcuts={shortcuts || undefined}
                          aria-description={howTo || undefined}
                        >
                          <span className="planStop__name">{stop.venueName.trim() || UNRESOLVED_ACCEPTED_STOP_LABEL}</span>
                        </Link>
                        {meta ? <span className="planStop__meta">{meta}</span> : null}
                      </div>
                      <div className="planStop__aside">
                        {shownStamp ? (
                          <strong className={`planStop__price ${shownStamp.bandClass}`.trim()}>{shownStamp.text}</strong>
                        ) : <small className="planStop__unpriced">{priceStandingLabel("none")}</small>}
                        {ownCrawl ? <>
                          {onManualSwap ? (
                            <button className="planStop__clear" type="button" data-stop-action
                              disabled={firstLocked && index === 0}
                              onClick={() => onManualSwap(stop.key)} aria-label={`Swap ${stop.venueName}`}>
                              <ArrowLeftRight size={20} aria-hidden="true" />
                            </button>
                          ) : null}
                          {removable ? <button
                            className="planStop__clear"
                            type="button"
                            data-stop-action
                            disabled={!canDelete}
                            onClick={(event) => remove(index, event.detail === 0)}
                            aria-label={`Remove ${stop.venueName}`}
                          >
                            <X size={20} aria-hidden="true" />
                          </button> : null}
                        </> : <span className="planStop__actions">
                          <button
                            className="planStop__swap planComposer__swap"
                            type="button"
                            data-stop-action
                            onClick={() => {
                              if (!stop.venueName.trim()) focusAfter.current = stop.key;
                              onSwap?.(stop.key);
                            }}
                            disabled={swapDisabled?.(stop, index)}
                            aria-label={swapLabel?.(stop, index)}
                            title={stop.alternatives.length > 0 ? `${stop.alternatives.length} other pubs` : undefined}
                          >
                            <ArrowLeftRight size={20} aria-hidden="true" />
                          </button>
                          {canDelete ? (
                            // A mouse cannot swipe, so in a list too narrow for Remove
                            // beside the card this slides the card over to show it.
                            // The CSS shows it only there.
                            <button
                              className="planStop__more"
                              type="button"
                              data-stop-action
                              onClick={() => setRevealedKey(stop.key)}
                              aria-expanded={revealedKey === stop.key}
                              aria-label={`Show Remove for stop ${index + 1}`}
                            >
                              <Ellipsis size={20} aria-hidden="true" />
                            </button>
                          ) : null}
                        </span>}
                      </div>
                    </div>
                  </div>
                  {showSwipeRemove ? (
                  <button
                    className="planStop__remove planComposer__remove"
                    type="button"
                    data-stop-action
                    onClick={(event) => remove(index, event.detail === 0)}
                    disabled={removeDisabled(stop, index)}
                    aria-label={removeLabel?.(stop, index)}
                  >
                    Remove
                  </button>
                  ) : null}
                </div>
              ) : (
                <div className="planStop__card planStop__card--empty">
                  <div className="planStop__surface">
                    <span className="planStop__badge" aria-hidden="true">{index + 1}</span>
                    <StopFinder
                      label={`Find a pub for stop ${index + 1}`}
                      byValue={byValue}
                      onPick={(venue) => {
                        focusAfter.current = stop.key;
                        onPick?.(stop.key, venue);
                      }}
                    />
                    {removable ? (
                    <button
                      className="planStop__drop planComposer__remove"
                      type="button"
                      data-stop-action
                      onClick={(event) => remove(index, event.detail === 0)}
                      disabled={removeDisabled(stop, index)}
                      aria-label={removeLabel?.(stop, index)}
                    >
                      Remove
                    </button>
                    ) : null}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {ownCrawl ? null : <><datalist id="plan-venue-options">
        {options.map(({ value, venue }) => (
          <option key={venue.id} value={value}>{value === venue.name ? placeOf(venue) : null}</option>
        ))}
      </datalist>
      <button className="planComposer__add planStops__add" type="button" disabled={!canAdd} onClick={onAdd}>
        Add another stop
      </button></>}
    </div>
  );
}
