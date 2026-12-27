"use client";

import { useAuth } from "@/components/auth/AuthProvider";
import type { CommunityPricesState } from "@/components/map/useCommunityPrices";
import { usePriceEvidenceMission } from "@/components/nearme/usePriceEvidenceMission";
import type { CommunityPriceMapReach } from "@/lib/communityPrice";
import type { DrinkCategory } from "@/lib/drinks";
import type { PriceCurrency } from "@/lib/formatGbp";

import VenuePriceEntryPanel from "./VenuePriceEntryPanel";

export default function VenueSheetPriceEntry({
  venueId,
  venueName,
  isPub,
  communityPrices,
  canSubmitPrice,
  showSignInGate,
  focusSignIn,
  authLoading,
  baselinePriceGbp,
  currency,
  latestPintDropAt,
  focusRequest,
  includeSignals,
  laneCategory,
  mapReach,
  onLogged,
}: {
  venueId: string;
  venueName: string;
  isPub: boolean;
  communityPrices: CommunityPricesState;
  canSubmitPrice: boolean;
  showSignInGate: boolean;
  focusSignIn: boolean;
  authLoading: boolean;
  baselinePriceGbp?: number | null;
  currency?: PriceCurrency;
  latestPintDropAt?: number | null;
  focusRequest?: number;
  includeSignals?: boolean;
  laneCategory?: DrinkCategory;
  mapReach?: CommunityPriceMapReach;
  onLogged?: (venueId: string) => void;
}) {
  const { user, handle, identityResolved } = useAuth();
  const { mission, dismiss, complete, status } = usePriceEvidenceMission({
    venueIds: [venueId],
    enabled: Boolean(isPub && identityResolved && user && handle && canSubmitPrice),
    surface: "map",
  });

  return (
    <VenuePriceEntryPanel
      venueId={venueId}
      venueName={venueName}
      communityPrices={communityPrices}
      canSubmitPrice={canSubmitPrice}
      showSignInGate={showSignInGate}
      focusSignIn={focusSignIn}
      authLoading={authLoading}
      baselinePriceGbp={baselinePriceGbp}
      currency={currency}
      latestPintDropAt={latestPintDropAt}
      focusRequest={focusRequest}
      includeSignals={includeSignals}
      laneCategory={laneCategory}
      mapReach={mapReach}
      mission={mission?.venueId === venueId ? mission : null}
      missionPending={status === "loading"}
      onDismissMission={dismiss}
      onMissionFulfilled={complete}
      onLogged={onLogged}
    />
  );
}
