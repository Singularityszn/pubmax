"use client";

import { useState, useSyncExternalStore } from "react";

import type { useSavedChoiceOwner } from "@/components/auth/useSavedChoiceOwner";
import { Button } from "@/components/ui/button";
import { BUDGET_CHOICES, isBudgetChoiceId } from "@/lib/budgetChoice";
import { NEAR_DRINK_FILTERS_KEY, subscribeDeviceIdentity } from "@/lib/deviceAccountIdentity";
import { decodeDrinkFilters, encodeDrinkFilters, type NearDrinkFilters } from "@/lib/nearDrinkFilters";
import { safeLocalStorage, safeStorageGet } from "@/lib/safeStorage";

type Owner = ReturnType<typeof useSavedChoiceOwner>;

function subscribe(listener: () => void) {
  const stop = subscribeDeviceIdentity(listener);
  window.addEventListener(NEAR_DRINK_FILTERS_KEY, listener);
  return () => {
    stop();
    window.removeEventListener(NEAR_DRINK_FILTERS_KEY, listener);
  };
}

function read() {
  return safeStorageGet(safeLocalStorage(), NEAR_DRINK_FILTERS_KEY);
}

export function useNearDrinkLimits(account: Owner, initial: NearDrinkFilters, mapChip: NearDrinkFilters["chip"] | null) {
  const [draft, edit] = useState<NearDrinkFilters | null>(null);
  const [failed, setFailed] = useState(false);
  const allowed = account.deviceOwner === account.owner && (account.signedOut || Boolean(account.owner));
  const raw = useSyncExternalStore(subscribe, () => allowed && account.isCurrent() ? read() : null, () => null);
  const saved = decodeDrinkFilters(raw);
  const kept = saved ?? initial;
  // The drink on the map now is a fresher choice than the one kept on this device.
  const filters = draft ?? (mapChip ? { ...kept, chip: mapChip } : kept);

  function remember(value: NearDrinkFilters | null) {
    const storage = safeLocalStorage();
    if (!storage || !allowed || !account.isCurrent()) { setFailed(true); return; }
    const next = value && encodeDrinkFilters(value);
    try {
      if (next) storage.setItem(NEAR_DRINK_FILTERS_KEY, next);
      else storage.removeItem(NEAR_DRINK_FILTERS_KEY);
      if (read() !== next) { setFailed(true); return; }
      setFailed(false);
      edit(value);
      window.dispatchEvent(new Event(NEAR_DRINK_FILTERS_KEY));
    } catch {
      setFailed(true);
    }
  }

  return { filters, edit, saved, allowed, failed, remember };
}

export default function NearDrinkLimits({
  filters, edit, saved, allowed, failed, remember, pounds,
}: ReturnType<typeof useNearDrinkLimits> & {
  /** False where the prices are in euros: the limits are in pounds. */
  pounds: boolean;
}) {
  const { budget, minutes } = filters;
  const same = saved && encodeDrinkFilters(saved) === encodeDrinkFilters(filters);
  const cost = BUDGET_CHOICES.find((choice) => choice.id === budget)?.label;
  return (
    <details className="nmnLimits">
      <summary>{!pounds ? "Walk time" : budget === "any" && minutes === 15 ? "Budget and walk time" : `${cost} · About ${minutes} min`}</summary>
      {pounds && <label>Limit per drink
        <select className="uiChip" value={budget} onChange={(event) => {
          const id = event.target.value;
          if (isBudgetChoiceId(id)) edit({ ...filters, budget: id });
        }}>
          {BUDGET_CHOICES.map((choice) => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
        </select>
      </label>}
      <label>Estimated walk
        <select className="uiChip" value={minutes} onChange={(event) => edit({ ...filters, minutes: event.target.value === "10" ? 10 : 15 })}>
          <option value="10">10 minutes</option>
          <option value="15">15 minutes</option>
        </select>
      </label>
      {allowed && <div className="nmnLimitsActions">
        {!same && <Button type="button" variant="secondary" onClick={() => remember(filters)}>
          {saved ? "Update saved filters" : "Remember on this device"}
        </Button>}
        {saved && <Button type="button" variant="secondary" onClick={() => remember(null)}>Forget saved filters</Button>}
      </div>}
      <p role="status" className="nmnAnythingNote">
        {failed ? "Couldn’t change saved filters. You can still search." : same ? "Drink, limit and walk time saved on this device." : ""}
      </p>
    </details>
  );
}
