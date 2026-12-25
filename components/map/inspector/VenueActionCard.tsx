"use client";

import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { useEffect, useEffectEvent, useId, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { GlassWater, Megaphone, MoreHorizontal, Users } from "lucide-react";

import { useAuth } from "@/components/auth/AuthProvider";
import { ContributionGateDialog } from "@/components/identity/ContributionGateDialog";
import { useSheetFooterSlot } from "@/components/mobile/sheetFooterContext";
import LastOrdersBellSlot from "@/components/wild/LastOrdersBellSlot";
import type { ContributionGateStatus } from "@/lib/contributionGateStatus";
import { readProviderAccountRevision, subscribeProviderIdentityRevision } from "@/lib/authProviderRevision";
import { TABLE_REQUEST_ACTION_LABEL, TABLE_REQUESTS_LIVE } from "@/lib/tableRequests";
import { consumeTableRequestIntent } from "@/lib/tableRequestIntent";
import { venueTableRequestUrl } from "@/lib/venueMapUrl";
import {
  SUMMON_ACTION_LABEL,
  summonArrivalLine,
  summonTimeFromSearch,
} from "@/lib/summonMates";
import type { ShareFeedback } from "@/lib/venueShare";
import { isPubVenue } from "@/lib/venueKindFilters";
import { LOG_PRICE_DOOR_LABEL } from "@/lib/logPriceDoorLabel";
import type { Venue } from "@/lib/venues";

import "./venueActionCard.css";

// The form is its own chunk: most sheets never open it.
const TableRequestDialog = dynamic(() => import("./TableRequestDialog"), { ssr: false });
const TableSoonDialog = dynamic(() => import("./TableSoonDialog"), { ssr: false });
const SummonMatesDialog = dynamic(() => import("./SummonMatesDialog"), { ssr: false });

function subscribeArrivalSearch(onChange: () => void): () => void {
  window.addEventListener("popstate", onChange);
  return () => window.removeEventListener("popstate", onChange);
}

function readArrivalSearch(): string {
  return window.location.search;
}

export default function VenueActionCard({
  venue,
  summary,
  onLogPrice,
  currentShareFeedback,
  acceptanceError = null,
}: {
  venue: Venue;
  /** The price, the walk and the coral door, read by the map (VenueActionSummary). */
  summary?: ReactNode;
  onLogPrice?: () => void;
  /** What the photo's Share button just did. */
  currentShareFeedback: ShareFeedback | null;
  acceptanceError?: string | null;
}) {
  const footerSlot = useSheetFooterSlot();
  const { configured, loading, user, handle } = useAuth();
  const accountRevision = useSyncExternalStore(subscribeProviderIdentityRevision, readProviderAccountRevision, () => 0);
  const pub = isPubVenue(venue);
  const tableGated = TABLE_REQUESTS_LIVE && configured;
  const search = useSearchParams();
  // Map-owned history retains Next's marker, so router search can lag the address bar.
  const arrivalSearch = useSyncExternalStore(subscribeArrivalSearch, readArrivalSearch, () => search?.toString() ?? "");
  // Kept by venue id, so selecting another pub never carries a half-typed
  // request or an open gate across.
  const [tableVenueId, setTableVenueId] = useState<string | null>(null);
  const [initialPartySize, setInitialPartySize] = useState<number | undefined>();
  const [gate, setGate] = useState<{ venueId: string; status: ContributionGateStatus } | null>(null);
  const [summonVenueId, setSummonVenueId] = useState<string | null>(null);
  const [openMoreVenueId, setOpenMoreVenueId] = useState<string | null>(null);
  const moreActionsId = useId();
  const tableOpen = tableVenueId === venue.id;
  const summonOpen = summonVenueId === venue.id;
  const moreActionsOpen = openMoreVenueId === venue.id;
  const arrivalTime = pub ? summonTimeFromSearch(arrivalSearch, venue.id) : null;
  const gateStatus = gate?.venueId === venue.id ? gate.status : null;

  // Signed in with a handle, or a deployment with no sign-in at all (where the
  // form can only ever hand back the pub's own address). A session
  // still resolving opens the form too: the route gates the send.
  function askForTable(partySize?: number): void {
    setInitialPartySize(partySize);
    if (tableGated && !loading && !user) {
      setGate({ venueId: venue.id, status: "sign_in_required" });
      return;
    }
    if (tableGated && !loading && user && !handle) {
      setGate({ venueId: venue.id, status: "onboarding_required" });
      return;
    }
    setGate(null);
    setTableVenueId(venue.id);
  }

  // Take the consumed ask out of the address, keeping every other param.
  function clearTableAsk(search: string): void {
    window.history.replaceState(
      window.history.state,
      "",
      `${window.location.pathname}${search ? `?${search}` : ""}${window.location.hash}`,
    );
  }

  // A signed-out reader who declines the gate has declined the ask: the
  // address stops carrying it, or the next visit reopens the gate.
  function closeGate(): void {
    const intent = consumeTableRequestIntent(window.location.search, venue.id, pub);
    if (intent) clearTableAsk(intent.search);
    setGate(null);
  }

  // Sign-in can leave the page, so the gate needs the URL for the return.
  // Consume ungated links immediately so a later auth update cannot reopen the dialog.
  const openTableArrival = useEffectEvent((partySize: number, consumedSearch: string) => {
    if (tableGated && (!user || !handle)) {
      askForTable(partySize);
      return;
    }
    clearTableAsk(consumedSearch);
    askForTable(partySize);
  });
  useEffect(() => {
    if (tableGated && loading) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      const intent = consumeTableRequestIntent(window.location.search, venue.id, pub);
      if (!intent) return;
      if (intent.partySize === null) {
        clearTableAsk(intent.search);
        return;
      }
      openTableArrival(intent.partySize, intent.search);
    });
    return () => { active = false; };
  }, [venue.id, pub, tableGated, loading, user?.id, handle]);

  const card = (
    <div
      className="venueActionCard"
      data-venue-action-card={venue.id}
      role="group"
      aria-label={`${venue.name}, price and actions`}
    >
      {/* The wild Last Orders Bell: nothing while the wild switch is off. */}
      <LastOrdersBellSlot
        venueId={venue.id}
        venueName={venue.name}
        lat={venue.latitude}
        lng={venue.longitude}
        variant="sheet"
      />
      {summary}
      {arrivalTime ? (
        <p className="venueSummonArrival" data-venue-summon-arrival="">
          {summonArrivalLine(arrivalTime)}
        </p>
      ) : null}
      <div className="venueSheetStickyBar venueActionCardActions" role="group" aria-label="Venue actions">
        {pub ? (
          <>
            <button
              type="button"
              className="venueSheetStickyGhost venueActionMoreToggle"
              aria-controls={moreActionsId}
              aria-expanded={moreActionsOpen}
              aria-label={moreActionsOpen ? `Hide more actions for ${venue.name}` : `More actions for ${venue.name}`}
              onClick={() => setOpenMoreVenueId(moreActionsOpen ? null : venue.id)}
            >
              <MoreHorizontal size={16} aria-hidden="true" />
              <span>More</span>
            </button>
            <div
              id={moreActionsId}
              className="venueActionSecondaryActions"
              hidden={!moreActionsOpen}
              role="group"
              aria-label={`More actions for ${venue.name}`}
            >
              {onLogPrice ? (
                <button
                  type="button"
                  className="venueSheetStickyGhost"
                  data-log-door=""
                  aria-label={`${LOG_PRICE_DOOR_LABEL} at ${venue.name}`}
                  onClick={() => {
                    setOpenMoreVenueId(null);
                    onLogPrice();
                  }}
                >
                  <GlassWater size={16} aria-hidden="true" />
                  {LOG_PRICE_DOOR_LABEL}
                </button>
              ) : null}
              <button
                type="button"
                className="venueSheetStickyGhost"
                aria-haspopup="dialog"
                aria-label={`${TABLE_REQUEST_ACTION_LABEL} at ${venue.name}`}
                onClick={() => askForTable()}
              >
                <Users size={16} aria-hidden="true" />
                {TABLE_REQUEST_ACTION_LABEL}
              </button>
              <button
                type="button"
                className="venueSheetStickyGhost"
                data-venue-summon=""
                aria-haspopup="dialog"
                aria-label={`${SUMMON_ACTION_LABEL} to ${venue.name}`}
                onClick={() => setSummonVenueId(venue.id)}
              >
                <Megaphone size={16} aria-hidden="true" />
                {SUMMON_ACTION_LABEL}
              </button>
            </div>
          </>
        ) : null}
        {currentShareFeedback ? (
          <span
            role={currentShareFeedback.tone === "error" ? "alert" : "status"}
            className={`venueSheetShareFeedback ${currentShareFeedback.tone}`}
          >
            {currentShareFeedback.text}
          </span>
        ) : null}
        {acceptanceError ? (
          <span role="alert" className="venueSheetShareFeedback error">
            {acceptanceError}
          </span>
        ) : null}
      </div>
      {tableOpen && !TABLE_REQUESTS_LIVE ? (
        <TableSoonDialog key={venue.id} venue={venue} onClose={() => setTableVenueId(null)} />
      ) : null}
      {tableOpen && TABLE_REQUESTS_LIVE ? (
        <TableRequestDialog
          key={venue.id}
          venue={venue}
          initialPartySize={initialPartySize}
          source={initialPartySize === undefined ? "sheet" : "pal"}
          onClose={() => setTableVenueId(null)}
        />
      ) : null}
      {summonOpen ? (
        <SummonMatesDialog key={`${venue.id}:${accountRevision}`} venue={venue} onClose={() => setSummonVenueId(null)} />
      ) : null}
      {gateStatus ? (
        <ContributionGateDialog
          mode={gateStatus}
          purpose="table_request"
          tableVenue={venue}
          error={null}
          onClose={closeGate}
          returnTo={initialPartySize === undefined ? undefined : venueTableRequestUrl(venue.id, initialPartySize)}
        />
      ) : null}
    </div>
  );

  return footerSlot ? createPortal(card, footerSlot) : card;
}
