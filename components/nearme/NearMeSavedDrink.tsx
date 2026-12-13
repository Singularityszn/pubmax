"use client";

import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import type { DrinkCategory } from "@/lib/drinks";
import { readDeviceNightDrink, subscribeDeviceNightProfile } from "@/lib/nightProfileClient";
import { savedDrinkFromProfile, savedDrinkIsShowing, type SavedDrink } from "@/lib/savedDrinkPreference";
import { useCheckSavedChoice, useSavedChoiceAccount } from "@/components/map/useCheckSavedChoice";

import "./nearMeSavedDrink.css";

export type NearMeSavedDrinkProps = {
  cityId: string;
  drinkLane: DrinkCategory;
  noAlcoholView: boolean;
  /** Put the map under the saved drink. Nothing changes until the reader taps. */
  onShow: (saved: SavedDrink) => void;
};

export default function NearMeSavedDrink(props: NearMeSavedDrinkProps) {
  const account = useSavedChoiceAccount();
  return <SavedDrinkOffer {...props} account={account} />;
}

export function SavedDrinkOffer({
  account, cityId, drinkLane, noAlcoholView, onShow,
}: NearMeSavedDrinkProps & { account: ReturnType<typeof useSavedChoiceAccount> }) {
  const checkChoice = useCheckSavedChoice();
  const deviceDrink = useSyncExternalStore(
    subscribeDeviceNightProfile,
    () => savedDrinkFromProfile(readDeviceNightDrink(), cityId),
    () => null,
  );
  const accountDrink = savedDrinkFromProfile(account.profile, cityId);
  const saved = account.pending ? null : accountDrink?.kind === "zero-proof" ? accountDrink : deviceDrink;
  if (!saved || savedDrinkIsShowing(saved, { drinkLane, noAlcoholView })) return null;
  return (
    <div className="nmnSavedDrink">
      <p className="nmnSavedDrinkText">Your saved drink is {saved.label}. {accountDrink?.kind === "zero-proof" ? "Saved to your account." : "Saved on this device."}</p>
      <Button variant="secondary" disabled={checkChoice.busy} onClick={() => {
        const current = () => account.isCurrent()
          && (accountDrink?.kind === "zero-proof" || savedDrinkFromProfile(readDeviceNightDrink(), cityId) === saved);
        void checkChoice.check(account.owner, (latest) => current()
          && (savedDrinkFromProfile(latest, cityId)?.kind === "zero-proof") === (accountDrink?.kind === "zero-proof"), () => {
          if (current()) onShow(saved);
        });
      }}>Show {saved.label} on the map</Button>
      {checkChoice.error ? <p className="nmnSavedDrinkText" role="alert">{checkChoice.error}</p> : null}
    </div>
  );
}
