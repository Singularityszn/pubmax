"use client";

import { useId, useSyncExternalStore } from "react";

import { Chip } from "@/components/ui/chip";
import type { DrinkCategory } from "@/lib/drinks";
import { setTwentyBuysOn, subscribeTwentyBuys, twentyBuysOn, twentyBuysUnits } from "@/lib/twentyBuys";

import "./twentyBuysChip.css";

/** The £20 lens switch, beside the drink choices. Off by default, kept for the session. */
export default function TwentyBuysChip({ drink }: { drink: DrinkCategory }) {
  const on = useSyncExternalStore(subscribeTwentyBuys, twentyBuysOn, () => false);
  const noteId = useId();
  const many = twentyBuysUnits(drink)[1];
  return (
    <div className="twentyBuysChip">
      <Chip aria-pressed={on} aria-describedby={noteId} onClick={() => setTwentyBuysOn(!on)}>
        £20 buys{on ? ` · ${many}` : ""}
      </Chip>
      <p id={noteId} className="twentyBuysChipNote">
        {on ? `Each priced pin shows how many ${many} £20 buys there.` : `Show how many ${many} £20 buys at each pub.`}
      </p>
    </div>
  );
}
