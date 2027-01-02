"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useSyncExternalStore, type MouseEvent } from "react";

import { useSavedChoiceOwner } from "@/components/auth/useSavedChoiceOwner";
import VenueDirectionsButton from "@/components/map/inspector/VenueDirectionsButton";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { budgetCeiling } from "@/lib/budgetChoice";
import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { formatDistance } from "@/lib/formatDistance";
import { currencyForVenueId, formatGbp } from "@/lib/formatGbp";
import { formatSelectionHint } from "@/lib/mapSelectionHistory";
import {
  cheapestNearDrinks, findNearDrinks, isMeasuredSize, isNearDrinkPlace, NEAR_DRINK_CHOICES, nearDrink,
  nearDrinkForMapPick, nearDrinkMoney, usualPrice, type NearDrink, type NearDrinkId, type NearDrinkPub, type NearDrinkRow,
} from "@/lib/nearDrinks";
import { readNearDrinkArea } from "@/lib/nearDrinksClient";
import { readDeviceNightDrink, subscribeDeviceNightProfile } from "@/lib/nightProfileClient";
import { savedDrinkFromProfile } from "@/lib/savedDrinkPreference";
import { venueMapUrl, venueShareMapUrl } from "@/lib/venueMapUrl";
import { LONGEST_SHOWN_WALK_KM } from "@/lib/walkMinutes";

import NearDrinkLimits, { useNearDrinkLimits } from "./NearDrinkLimits";
import type { NearDrinkFinderProps } from "./NearDrinks";
import "./nearPlayful.css";

const FIRST_ROWS = 5;
const FIRST_GROUPS = 3;
const FIRST_GROUP_ROWS = 3;
const MORE_ROWS = 10;

function distanceText(km: number): string {
  return formatDistance(km * 1000, {
    roundToMetres: 10,
    metres: (m) => m ? `${m} m` : "Under 10 m",
    kilometres: (value) => `${value.toFixed(1)} km`,
  });
}

function DrinkRow({ row: { pub, price }, onOpenPub }: { row: NearDrinkRow } & Pick<NearDrinkFinderProps, "onOpenPub">) {
  const [, drink, size] = price;
  // A lone menu footnote has no legend in this list. Keep grades such as VS***.
  const label = drink.replace(/(\p{L})\*$/u, "$1");
  const href = isNationalBaseVenueId(pub.id) ? venueShareMapUrl(pub.id, formatSelectionHint(pub.lat, pub.lng)) : venueMapUrl(pub.id);
  const open = (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (onOpenPub?.({ id: pub.id, lat: pub.lat, lng: pub.lng })) event.preventDefault();
  };
  const walk = pub.km <= LONGEST_SHOWN_WALK_KM ? ` · ${pub.minutes} min walk` : "";
  return (
    <li className="nmnDrinkRow">
      <Link<string> prefetch={false} className="nmnDrinkPub" href={href} onClick={open}>
        <span className="nmnDrinkMain">
          <span className="nmnDrinkPubName">{pub.name}</span>
          <span className="nmnAnythingDrink">{label}</span>
          <span className="nmnAnythingMeta">{distanceText(pub.km)}{walk}</span>
        </span>
        <span className="nmnDrinkPrice">
          <span className="nmnDrinkFigure">{nearDrinkMoney(pub.id, price)}</span>
          <span className="nmnAnythingMeta">{size ?? "Size not stated"}</span>
        </span>
      </Link>
      <VenueDirectionsButton compact="icon" venue={{ id: pub.id, name: pub.name, latitude: pub.lat, longitude: pub.lng }} />
    </li>
  );
}

function RowList({ rows, onOpenPub }: { rows: readonly NearDrinkRow[] } & Pick<NearDrinkFinderProps, "onOpenPub">) {
  return (
    <ul className="nmnDrinkList">
      {rows.map((row) => <DrinkRow key={`${row.pub.id}-${row.price[2]}-${row.price[1]}`} row={row} onOpenPub={onOpenPub} />)}
    </ul>
  );
}

function withinLimit(pubs: readonly NearDrinkPub[], ceiling: number | null): readonly NearDrinkPub[] {
  if (ceiling === null) return pubs;
  return pubs.flatMap((pub) => {
    // The limit is in pounds, so a euro price is never held against it.
    const prices = currencyForVenueId(pub.id) === "GBP" ? pub.prices.filter(([pence]) => pence <= ceiling * 100) : [];
    return prices.length > 0 ? [{ ...pub, prices }] : [];
  });
}

function Results({ drink, found, minutes, ceiling, cheapest: preferCheapest, onOrder, onOpenPub }: {
  drink: NearDrink;
  found: readonly NearDrinkPub[];
  minutes: number;
  ceiling: number | null;
  cheapest: boolean;
  onOrder: (cheapest: boolean) => void;
} & Pick<NearDrinkFinderProps, "onOpenPub">) {
  const [more, setMore] = useState(0);
  const pubs = useMemo(() => withinLimit(found, ceiling), [found, ceiling]);
  const nearest = pubs[0];
  const inWalk = nearest !== undefined && nearest.minutes <= minutes;
  const canSort = inWalk && pubs.length > 1;
  const cheapest = canSort && preferCheapest;
  const groups = useMemo(() => (cheapest ? cheapestNearDrinks(pubs) : []), [cheapest, pubs]);
  if (!nearest) return (
    <p className="nmnAnythingEmpty">
      {ceiling === null || found.length === 0 ? `No ${drink.noun} prices yet.`
        : `No ${drink.noun} at ${formatGbp(ceiling)} or less within about ${minutes} minutes’ walk.`}
    </p>
  );
  const groupRows = FIRST_GROUP_ROWS + more * MORE_ROWS;
  const shownGroups = more ? groups : groups.slice(0, FIRST_GROUPS);
  const rows = pubs.slice(0, FIRST_ROWS + more * MORE_ROWS).map((pub) => ({ pub, price: usualPrice(drink.id, pub.prices) }));
  const hidden = cheapest
    ? groups.length > shownGroups.length || shownGroups.some((group) => group.rows.length > groupRows)
    : pubs.length > rows.length;
  return (
    <>
      <div className="nmnDrinkOrder">
        <p className="nmnAnythingHeading">
          {inWalk ? `${cheapest ? "Cheapest" : "Closest"} first, within about ${minutes} minutes’ walk`
            : `No ${drink.noun} within about ${minutes} minutes’ walk. The nearest is ${distanceText(nearest.km)} away.`}
        </p>
        {canSort ? (
          <Button type="button" variant="secondary" onClick={() => { onOrder(!cheapest); setMore(0); }}>
            {cheapest ? "Show closest first" : "Show cheapest first"}
          </Button>
        ) : null}
      </div>
      {cheapest ? shownGroups.map((group) => (
        <div key={`${group.size}-${currencyForVenueId(group.rows[0]!.pub.id)}`} className="nmnDrinkGroup">
          <h4 className="nmnAnythingHeading">{group.size ?? "Other sizes, closest first"}</h4>
          <RowList rows={group.rows.slice(0, groupRows)} onOpenPub={onOpenPub} />
        </div>
      )) : <RowList rows={rows} onOpenPub={onOpenPub} />}
      {cheapest && groups.some(({ size }) => !isMeasuredSize(size)) && (more > 0 || groups.length <= FIRST_GROUPS)
        ? <p className="nmnAnythingNote">Not ranked, because these menus give no exact size.</p> : null}
      {hidden ? <Button type="button" variant="secondary" onClick={() => setMore(more + 1)}>Show more</Button> : null}
    </>
  );
}

type Read = { key: string; place: string; pubs: readonly NearDrinkPub[] | null };

/** The pubs near the centre that list the drink, `null` when the read failed, `undefined` while it runs. */
function useNearDrinkPubs(centre: NearDrinkFinderProps["centre"], drink: NearDrinkId, minutes: number, answer = 0) {
  const { lat, lng } = centre;
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<Read | null>(null);
  const place = `${lat},${lng},${drink},${minutes}`;
  const key = `${place},${attempt},${answer}`;
  useEffect(() => {
    let current = true;
    const keep = (pubs: Read["pubs"]) => { if (current) setRead({ key, place, pubs }); };
    findNearDrinks({ lat, lng }, minutes, (cell) => readNearDrinkArea(drink, cell)).then(keep, () => keep(null));
    return () => { current = false; };
  }, [drink, key, lat, lng, minutes, place]);
  // The last answer still says which money this area uses while the next one loads.
  const near = read?.pubs?.[0];
  const pubs = read?.key === key || (read?.place === place && read.pubs) ? read.pubs : undefined;
  return { pubs, currency: near ? currencyForVenueId(near.id) : null, retry: () => setAttempt((count) => count + 1) };
}

/** The drink kept in the visitor's own settings on this device. */
function useDeviceDrink(): NearDrinkId | null {
  return useSyncExternalStore(subscribeDeviceNightProfile, () => {
    const profile = readDeviceNightDrink();
    const saved = savedDrinkFromProfile(profile, profile?.cityId ?? "");
    if (!saved) return null;
    return saved.kind === "zero-proof" ? "alcohol-free" : nearDrinkForMapPick(saved.category);
  }, () => null);
}

export default function NearDrinkFinder(props: NearDrinkFinderProps) {
  const account = useSavedChoiceOwner();
  const key = `${account.accountRevision}:${account.revision}:${account.owner}:${account.deviceOwner}:${props.drink ?? ""}`;
  return isNearDrinkPlace(props.centre) ? <Finder key={key} {...props} account={account} /> : null;
}

function Finder({ centre, drink: mapDrink, onOpenPub, page, account }: NearDrinkFinderProps & { account: ReturnType<typeof useSavedChoiceOwner> }) {
  const deviceDrink = useDeviceDrink();
  const limits = useNearDrinkLimits(account, { chip: deviceDrink ?? "pint", budget: "any", minutes: 15 }, mapDrink ?? null);
  const [cheapest, setCheapest] = useState(false);
  const { chip, budget, minutes } = limits.filters;
  const drink = nearDrink(chip) ?? NEAR_DRINK_CHOICES[0]!;
  const { pubs, currency, retry } = useNearDrinkPubs(centre, drink.id, minutes, page?.answer);
  // A drink chosen elsewhere joins the row, so the visitor can leave it and come back.
  const chosen = [...new Set([mapDrink, limits.saved?.chip, deviceDrink, chip])]
    .flatMap((id) => nearDrink(id) ?? [])
    .filter(({ id }) => !NEAR_DRINK_CHOICES.some((choice) => choice.id === id));
  const pounds = currency === "GBP";
  if (page?.failed && !pubs && !(pubs === undefined && currency)) return null;
  return (
    <section className="nmnAnything" aria-labelledby="near-drink-title">
      <h3 id="near-drink-title" className="nmnPlayfulTitle">Find a drink nearby</h3>
      <div className="nmnAnythingChips" role="group" aria-label="Pick a drink">
        {[...chosen, ...NEAR_DRINK_CHOICES].map(({ id, label }) => (
          <Chip key={id} aria-pressed={id === drink.id} onClick={() => limits.edit({ ...limits.filters, chip: id })}>{label}</Chip>
        ))}
      </div>
      <div className="nmnAnythingAnswer" aria-live="polite" aria-busy={pubs === undefined}>
        {pubs === undefined ? <p className="nmnAnythingEmpty">Looking for {drink.noun} near you…</p>
          : pubs === null ? (
            <>
              <p className="nmnAnythingEmpty">Couldn’t load {drink.noun} prices.</p>
              <Button type="button" variant="secondary" onClick={retry}>Try again</Button>
            </>
          ) : (
            <Results key={`${drink.id}-${budget}-${minutes}`} drink={drink} found={pubs} minutes={minutes}
              ceiling={pounds ? budgetCeiling(budget) : null} cheapest={cheapest} onOrder={setCheapest} onOpenPub={onOpenPub} />
          )}
      </div>
      {currency && <NearDrinkLimits {...limits} pounds={pounds} />}
    </section>
  );
}
