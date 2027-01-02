"use client";

import { useMapBudget, useShowBudgetControl } from "@/components/map/twentyBuys/BudgetContext";
import { useId, useSyncExternalStore } from "react";

import { Chip } from "@/components/ui/chip";
import type { DrinkCategory } from "@/lib/drinks";
import { setTwentyBuysOn, subscribeTwentyBuys, twentyBuysOn, twentyBuysUnits } from "@/lib/twentyBuys";

import "./twentyBuysChip.css";

/** The local budget switch, beside the drink choices. Off by default, kept for the session. */
export default function TwentyBuysChip({ drink }: { drink: DrinkCategory }) {
  const budget = useMapBudget();
  const on = useSyncExternalStore(subscribeTwentyBuys, twentyBuysOn, () => false);
  const noteId = useId();
  if (!useShowBudgetControl(on)) return null;
  const many = twentyBuysUnits(drink)[1];
  return (
    <div className="twentyBuysChip">
      <Chip aria-pressed={on} aria-describedby={noteId} onClick={() => setTwentyBuysOn(!on)}>
        {budget} buys{on ? ` · ${many}` : ""}
      </Chip>
      <p id={noteId} className="twentyBuysChipNote">
        {on ? `Pins show how many ${many} ${budget} buys.` : `Show how many ${many} ${budget} buys at each pub.`}
      </p>
    </div>
  );
}
