"use client";

import { useSyncExternalStore } from "react";
import { useAuth } from "@/components/auth/authContext";
import { Button } from "@/components/ui/button";
import type { DrinkCategory } from "@/lib/drinks";
import { readDeviceNightDrink, subscribeDeviceNightProfile } from "@/lib/nightProfileClient";
import { savedDrinkFromProfile, savedDrinkIsShowing, type SavedDrink } from "@/lib/savedDrinkPreference";
import { useSavedNightProfile } from "@/lib/useSavedNightProfile";
import { deviceAccountOwner, readDeviceAccountSessionRevision, subscribeDeviceAccountSession, subscribeDeviceIdentity } from "@/lib/deviceAccountIdentity";
import { safeLocalStorage } from "@/lib/safeStorage";
import { useCheckSavedChoice } from "@/components/map/useCheckSavedChoice";

import "./nearMeSavedDrink.css";

export type NearMeSavedDrinkProps = {
  cityId: string;
  drinkLane: DrinkCategory;
  noAlcoholView: boolean;
  /** Put the map under the saved drink. Nothing changes until the reader taps. */
  onShow: (saved: SavedDrink) => void;
};

export default function NearMeSavedDrink({ cityId, drinkLane, noAlcoholView, onShow }: NearMeSavedDrinkProps) {
  const auth = useAuth();
  const deviceOwner = useSyncExternalStore(subscribeDeviceIdentity, () => deviceAccountOwner(safeLocalStorage()), () => null);
  const sessionRevision = useSyncExternalStore(subscribeDeviceAccountSession, readDeviceAccountSessionRevision, () => 0);
  const accountId = auth.user?.id ?? auth.session?.user.id ?? null;
  const consistent = !auth.user || !auth.session || auth.user.id === auth.session.user.id;
  const ownerKey = auth.identityResolved && auth.providerAuthState === "authenticated" && accountId && auth.getCurrentUserId() === accountId && consistent && (!deviceOwner || deviceOwner === accountId)
    ? `${accountId}:${auth.accountRevision}` : null;
  const account = useSavedNightProfile(ownerKey);
  const checkChoice = useCheckSavedChoice();
  const deviceDrink = useSyncExternalStore(
    subscribeDeviceNightProfile,
    () => savedDrinkFromProfile(readDeviceNightDrink(), cityId),
    () => null,
  );
  const accountDrink = account.status === "ready" ? savedDrinkFromProfile(account.profile, cityId) : null;
  const accountPending = auth.providerAuthState !== "signed-out" && (!ownerKey || account.status !== "ready");
  const saved = accountPending ? null : accountDrink?.kind === "zero-proof" ? accountDrink : deviceDrink;
  if (!saved || savedDrinkIsShowing(saved, { drinkLane, noAlcoholView })) return null;
  return (
    <div className="nmnSavedDrink">
      <p className="nmnSavedDrinkText">Your saved drink is {saved.label}. {accountDrink?.kind === "zero-proof" ? "Saved to your account." : "Saved on this device."}</p>
      <Button variant="secondary" disabled={checkChoice.busy} onClick={() => {
        const current = () => auth.getCurrentUserId() === accountId && deviceAccountOwner(safeLocalStorage()) === deviceOwner && readDeviceAccountSessionRevision() === sessionRevision
          && (accountDrink?.kind === "zero-proof" || savedDrinkFromProfile(readDeviceNightDrink(), cityId) === saved);
        void checkChoice.check(ownerKey ? accountId : null, (latest) => current()
          && (savedDrinkFromProfile(latest, cityId)?.kind === "zero-proof") === (accountDrink?.kind === "zero-proof"), () => {
          if (current()) onShow(saved);
        });
      }}>Show {saved.label} on the map</Button>
      {checkChoice.error ? <p className="nmnSavedDrinkText" role="alert">{checkChoice.error}</p> : null}
    </div>
  );
}
