"use client";

import type { Route } from "next";
import Link from "next/link";
import { ArrowLeftRight, Ellipsis, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import PlanAddMorePubs from "@/components/plan/PlanAddMorePubs";
import { draftStopClosure, planStopPrice } from "@/components/plan/planStopPrice";
import type { DraftStop } from "@/components/plan/PlanComposer";
import { useStopGestures } from "@/components/plan/useStopGestures";
import { stopZoneEstimate } from "@/components/plan/usePlanPriceAbsence";
import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { categoryLabel } from "@/lib/drinks";
import { crawlWalkSummary, planWalkLeg, planWalkText } from "@/components/plan/planWalkLeg";
import { selectedDrinkReportDate } from "@/lib/planSelectedDrinkPriceEvidence";
import { UNRESOLVED_ACCEPTED_STOP_LABEL } from "@/lib/planCopy";
import { priceStandingLabel } from "@/lib/priceTier";
import { LONG_WALK_MINUTES } from "@/lib/routeLegs";
import {
  routePriceLabel,
  routePriceTotals,
  routeStopPricePence,
  type MeasuredLegMinutes,
} from "@/lib/planRouteView";
import { offeredPlanPubs, type PlanVenueOption } from "@/lib/planVenueOptions";
import { venueMapUrl } from "@/lib/venueMapUrl";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import type { TrainCrawl } from "@/lib/planDraft";
import { warmVenueDetail } from "@/lib/warmVenueDetail";
import type { ZonePintIndex } from "@/lib/zones";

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

function useStopPlace(venue?: PlanVenueOption) {
  const [detail, setDetail] = useState<{ id: string; address: string } | null>(null);
  // The city list can give just a borough. The invite reads the street from venue detail.
  const id = venue && !venue.address && !venue.locality && !isNationalBaseVenueId(venue.id) ? venue.id : null;
  useEffect(() => {
    if (!id) return;
    let active = true;
    void warmVenueDetail(id).then((result) => {
      if (!active || result.status !== "found" || result.savedAt || result.venue.retired || result.venue.id !== id) return;
      const address = typeof result.venue.address === "string" && result.venue.address.trim();
      if (address) setDetail({ id, address });
    });
    return () => { active = false; };
  }, [id]);
  return detail?.id === id ? detail.address : venue && placeOf(venue);
}

function StopMeta({ stop, venue, meet }: {
  stop: DraftStop;
  venue?: PlanVenueOption;
  meet: boolean;
}) {
  const place = useStopPlace(stop.selectedDrinkPriceEvidence ? undefined : venue);
  const meta = stop.selectedDrinkPriceEvidence
    ? `${categoryLabel(stop.selectedDrinkPriceEvidence.category)} · ${selectedDrinkReportDate(stop.selectedDrinkPriceEvidence)}`
    : place;
  if (!meet && !meta) return null;
  return (
    <span className="planStop__meta">
      {meet ? <span className="planStop__meet">Meet here{meta ? " · " : ""}</span> : null}
      {meta}
    </span>
  );
}

type FinderOption = { value: string; venue: PlanVenueOption };
const NO_MISSING_PRICES: ReadonlySet<string> = new Set();

function placeOf(venue: PlanVenueOption): string | undefined {
  return venue.address ?? venue.locality ?? venue.borough;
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
  heldVenueId?: string | null;
  allowHeldStopEdits?: boolean;
  ownCrawl?: boolean;
  onManualSwap?: (key: number) => void;
  measured: MeasuredLegMinutes;
  /** The train line the crawl follows. */
  train?: TrainCrawl;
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
  /** Add more pubs: adds a chosen pub to the route. Replaces the blank stop button. */
  onAddVenue?: (venue: PlanVenueOption) => void;
  /** The night's London start, for the long route note. */
  startInput?: string;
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
  heldVenueId = null,
  allowHeldStopEdits = false,
  ownCrawl = false,
  onManualSwap,
  measured,
  train,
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
  onAddVenue,
  startInput,
}: PlanStopListProps) {
  const [revealedKey, setRevealedKey] = useState<number | null>(null);
  const [revealedOn, setRevealedOn] = useState(refreshKey);
  if (revealedOn !== refreshKey) {
    setRevealedOn(refreshKey);
    setRevealedKey(null);
  }
  const keys = useMemo(() => stops.map((stop) => stop.key), [stops]);
  const firstLocked = !allowHeldStopEdits && Boolean(heldVenueId) && stops[0]?.venueId === heldVenueId;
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
  const offered = useMemo(() => ownCrawl ? [] : offeredPlanPubs(venues), [ownCrawl, venues]);
  const options = useMemo(() => finderOptions(offered), [offered]);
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
    return planStopPrice(stop, venue, estimate, allowPintPrices);
  });
  const legs = stops.slice(1).map((stop, previousIndex) => {
    const previous = stops[previousIndex]!;
    if (!isCard(previous, previousIndex) || !isCard(stop, previousIndex + 1)) return null;
    return planWalkLeg(previous, stop, measured, ownCrawl ? venueById : undefined, train);
  });
  const byTrain = legs.some((leg) => leg?.train);
  const walking = ownCrawl ? crawlWalkSummary(legs) : null;
  const cost = ownCrawl ? routePriceLabel(routePriceTotals(stops.map((stop, index) => routeStopPricePence(stop, prices[index])), stops)) : null;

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
      {byTrain ? <p className="planOwnCrawl__dragHint">Check that your train calls at each stop.</p> : null}
      <ol
        ref={listRef}
        key={refreshKey}
        className="planStops__list"
        data-fresh={refreshKey > 0 ? "true" : undefined}
        aria-label={byTrain ? "Stops, in order" : "Stops, in walking order"}
      >
        {stops.map((stop, index) => {
          const resolved = isCard(stop, index);
          const leg = legs[index - 1];
          const venue = venueById.get(stop.venueId);
          const walk = planWalkText(leg);
          const longWalk = (leg?.minutes ?? 0) > LONG_WALK_MINUTES;
          const shownStamp = prices[index];
          const closure = draftStopClosure(stop);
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
                    {walk}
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
                          href={isVerifiedClosedVenue(stop.venueId) ? `/pubs/${encodeURIComponent(stop.venueId)}` as Route : venueMapUrl(stop.venueId)}
                          prefetch={false}
                          draggable={false}
                          aria-keyshortcuts={shortcuts || undefined}
                          aria-description={howTo || undefined}
                        >
                          <span className="planStop__name">{stop.venueName.trim() || UNRESOLVED_ACCEPTED_STOP_LABEL}</span>
                        </Link>
                        <StopMeta stop={stop} venue={venue} meet={ownCrawl && index === 0} />
                      </div>
                      <div className="planStop__aside">
                        {shownStamp ? (
                          <strong className={`planStop__price ${shownStamp.bandClass}`.trim()}>{shownStamp.text}</strong>
                        ) : <small className="planStop__unpriced">{closure ?? priceStandingLabel("none")}</small>}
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
      {onAddVenue ? (
        <PlanAddMorePubs
          stops={stops.filter((stop, index) => isCard(stop, index))}
          venueById={venueById}
          pubs={offered}
          measured={measured}
          canAdd={canAdd}
          allowPintPrices={allowPintPrices}
          startInput={startInput}
          onAdd={onAddVenue}
          onAddByHand={onAdd}
        />
      ) : (
        <button className="planComposer__add planStops__add" type="button" disabled={!canAdd} onClick={onAdd}>
          Add another stop
        </button>
      )}</>}
    </div>
  );
}
