"use client";

import { useMemo, useSyncExternalStore } from "react";
import { SavedDrinkOffer } from "@/components/nearme/NearMeSavedDrink";
import { readMapChosenArea, subscribeMapChosenArea, type MapChosenNamedPlace } from "@/lib/mapChosenArea";
import { readDeviceNightProfile, subscribeDeviceNightProfile } from "@/lib/nightProfileClient";
import { readDeviceNightProfileProvenance } from "@/lib/nightProfileDeviceProvenance";
import { tryGetNightArea } from "@/lib/nightAreas";
import { safeLocalStorage } from "@/lib/safeStorage";
import { CITIES, pointInCityBounds, type CityId } from "@/lib/cities";
import type { DrinkCategory } from "@/lib/drinks";
import type { NightProfileInput } from "@/lib/nightProfile";
import type { SavedDrink } from "@/lib/savedDrinkPreference";
import type { ChooseAreaPick } from "./ChooseAreaSheet";
import { useCheckSavedChoice, useSavedChoiceAccount } from "./useCheckSavedChoice";

function subscribe(listener: () => void) {
  const stops = [subscribeDeviceNightProfile(listener), subscribeMapChosenArea(listener)];
  return () => stops.forEach((stop) => stop());
}

function snapshot() {
  const storage = safeLocalStorage();
  return JSON.stringify({
    profile: readDeviceNightProfileProvenance(storage) === "device" ? readDeviceNightProfile(storage) : null,
    area: readMapChosenArea(storage),
  });
}

function profileArea(profile: NightProfileInput | null, cityId: CityId): MapChosenNamedPlace | null {
  if (!profile || profile.cityId !== cityId || !profile.context.nightArea) return null;
  const area = tryGetNightArea(profile.context.nightArea);
  if (!area || area.cityId !== cityId) return null;
  return { kind: "night-area", cityId, slug: area.slug, label: area.name, center: [area.centre.lng, area.centre.lat] };
}

export default function SavedMapChoices({ cityId, drinkLane, noAlcoholView, onShowDrink, onPick }: {
  cityId: CityId;
  drinkLane?: DrinkCategory;
  noAlcoholView: boolean;
  onShowDrink?: (saved: SavedDrink) => void;
  onPick: (pick: ChooseAreaPick) => void;
}) {
  const raw = useSyncExternalStore(subscribe, snapshot, () => "null");
  const device = useMemo(() => JSON.parse(raw) as { profile: NightProfileInput | null; area: ReturnType<typeof readMapChosenArea> } | null, [raw]);
  const account = useSavedChoiceAccount();
  const checkChoice = useCheckSavedChoice();
  const accountForCity = account.profile?.cityId === cityId ? account.profile : null;
  const profile = accountForCity ?? (device?.profile?.cityId === cityId ? device.profile : null);
  let saved = account.pending ? null : profileArea(profile, cityId);
  let source = accountForCity ? "Saved to your account" : "Saved on this device";
  if (!account.pending && !profile && (!account.deviceOwner || account.owner) && device?.area && device.area.cityId === cityId && device.area.kind !== "near-me" && device.area.kind !== "city") {
    const stored = device.area;
    if (stored.kind === "night-area") {
      const area = tryGetNightArea(stored.slug);
      if (area?.cityId === cityId) saved = { kind: "night-area", cityId, slug: area.slug, label: area.name, center: [area.centre.lng, area.centre.lat] };
    } else if (pointInCityBounds(stored.center[1], stored.center[0], CITIES[cityId])) saved = stored;
    source = "Saved on this device";
  }
  return <>
    {saved ? <section aria-label="Saved area">
      <p className="chooseAreaNote">{source}</p>
      <button type="button" className="chooseAreaRow" disabled={checkChoice.busy} onClick={() => {
        const current = () => account.isCurrent() && snapshot() === raw;
        void checkChoice.check(account.owner, (latest) => current() && (accountForCity
          ? profileArea(latest, cityId)?.slug === saved.slug
          : !latest || latest.cityId !== cityId), () => {
          if (current()) onPick({ kind: "saved-area", area: saved });
        });
      }}>Use {saved.label}</button>
    </section> : null}
    {checkChoice.error ? <p className="chooseAreaNote" role="alert">{checkChoice.error}</p> : null}
    {drinkLane && onShowDrink ? <SavedDrinkOffer account={account} cityId={cityId} drinkLane={drinkLane} noAlcoholView={noAlcoholView} onShow={onShowDrink} /> : null}
  </>;
}
