import type { ReactNode } from "react";

import { hasFreshDrinkerPrice, venueSheetDoors } from "@/lib/venuePlanDoor";
import type { CrawlMode } from "@/lib/venues";

import VenueLogDoor from "./VenueLogDoor";
import VenuePeekPlanDoor from "./VenuePeekPlanDoor";

/**
 * The action card's doors, as lib/venuePlanDoor.ts decides them: the coral for
 * the first row, and the plan door as a ghost for the action row when the
 * coral is "Log what you paid". `logFirst` tells the price cell that the coral
 * already asks for a price, so the cell does not ask again.
 */
export function venueActionDoors(input: {
  venueId: string;
  venueName: string;
  isPub: boolean;
  phonePrice?: boolean;
  mode: CrawlMode;
  builtIds: readonly string[];
  onLog: () => void;
  onAcceptStop1: () => void;
  onToggleStop: (id: string) => void;
} & Parameters<typeof hasFreshDrinkerPrice>[0]): { coral: (onLog?: () => void) => ReactNode; ghost: ReactNode; logFirst: boolean } {
  const { logFirst, planDoor } = venueSheetDoors({
    isPub: input.isPub,
    mode: input.mode,
    builtIds: input.builtIds,
    venueId: input.venueId,
    canAcceptStop1: input.isPub,
    freshDrinkerPrice: hasFreshDrinkerPrice(input),
  });
  const door = (tone: "coral" | "ghost") => (
    <VenuePeekPlanDoor
      door={planDoor}
      venueId={input.venueId}
      venueName={input.venueName}
      onAcceptStop1={input.onAcceptStop1}
      onToggleStop={input.onToggleStop}
      tone={tone}
    />
  );
  const logPrimary = logFirst || Boolean(input.phonePrice && input.isPub);
  if (!logPrimary) return { coral: () => door("coral"), ghost: null, logFirst: false };
  return {
    coral: (onLog) => <VenueLogDoor venueName={input.venueName} onLog={input.phonePrice ? onLog : input.onLog} shortLabel={input.phonePrice} />,
    ghost: door("ghost"),
    logFirst: true,
  };
}
