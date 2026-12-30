"use client";

import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { GlassWater, Megaphone, MoreHorizontal, Users } from "lucide-react";

import { useAuth } from "@/components/auth/AuthProvider";
import { ContributionGateDialog } from "@/components/identity/ContributionGateDialog";
import { useSheetFooterSlot } from "@/components/mobile/sheetFooterContext";
import LastOrdersBellSlot from "@/components/wild/LastOrdersBellSlot";
import type { ContributionGateStatus } from "@/lib/contributionGateStatus";
import { readProviderAccountRevision, subscribeProviderIdentityRevision } from "@/lib/authProviderRevision";
import type { GuestTables } from "@/lib/tableService";
import { authedFetch, compositeActionSignal } from "@/lib/authedFetch";
import { subscribeVisiblePolling } from "@/lib/visiblePolling";
import { discardBody } from "@/lib/responseBody";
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

type TableDraft = { key: string; previous: string[]; editing?: boolean };

function tableView(result: GuestTables | null | undefined, draft: TableDraft | null, key: string) {
  const writing = draft?.key === key;
  return {
    showForm: writing || (result?.open && !result.requests.length),
    accepting: result?.open === true,
    otherRequest: Boolean(writing && result?.requests.some(row => !draft.previous.includes(row.id))),
  };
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
  const checkTables = configured && (TABLE_REQUESTS_LIVE || Boolean(user));
  const search = useSearchParams();
  // Map-owned history retains Next's marker, so router search can lag the address bar.
  const arrivalSearch = useSyncExternalStore(subscribeArrivalSearch, readArrivalSearch, () => search?.toString() ?? "");
  // Kept by venue id, so selecting another pub never carries a half-typed
  // request or an open gate across.
  const tableOrigin = useRef<HTMLElement | null>(null);
  const [tableVenueId, setTableVenueId] = useState<string | null>(null);
  const [initialPartySize, setInitialPartySize] = useState<number | undefined>();
  const [tables, setTables] = useState<{ key: string; check: number; result?: GuestTables | null }>({ key: "", check: 0 });
  const [check, setCheck] = useState(0);
  const refreshTables = useCallback(() => setCheck(current => current + 1), []);
  const [draft, setDraft] = useState<TableDraft | null>(null);
  const [summonVenueId, setSummonVenueId] = useState<string | null>(null);
  const [openMoreVenueId, setOpenMoreVenueId] = useState<string | null>(null);
  const moreActionsId = useId();
  const tableOpen = tableVenueId === venue.id;
  const summonOpen = summonVenueId === venue.id;
  const moreActionsOpen = openMoreVenueId === venue.id;
  const arrivalTime = pub ? summonTimeFromSearch(arrivalSearch, venue.id) : null;
  const userId = user?.id;
  const tableKey = `${venue.id}:${accountRevision}:${userId ?? ""}`;
  const result = tables.key === tableKey ? tables.result : undefined;
  const { showForm, accepting, otherRequest } = tableView(result, draft, tableKey);
  const gateStatus: ContributionGateStatus | null = !tableOpen || !showForm || loading ? null
    : !user ? "sign_in_required" : !handle ? "onboarding_required" : null;

  function askForTable(button: HTMLElement, partySize?: number) {
    tableOrigin.current = button;
    setInitialPartySize(partySize);
    setDraft(null);
    setTables({ key: "", check: 0 });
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

  function closeGate() {
    const intent = consumeTableRequestIntent(window.location.search, venue.id, pub);
    if (intent) clearTableAsk(intent.search);
    setTableVenueId(null);
  }

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      const intent = consumeTableRequestIntent(window.location.search, venue.id, pub);
      if (!intent) return;
      if (intent.partySize === null) clearTableAsk(intent.search);
      else {
        tableOrigin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setInitialPartySize(intent.partySize);
        setDraft(null);
        setTables({ key: "", check: 0 });
        setTableVenueId(venue.id);
      }
    });
    return () => { active = false; };
  }, [venue.id, pub]);

  useEffect(() => {
    if (tableOpen && checkTables && !loading) return subscribeVisiblePolling(refreshTables, 30_000, () => {}, 0);
  }, [tableOpen, checkTables, loading, refreshTables]);

  // Check only on demand. A closed pub never asks anyone to sign in.
  useEffect(() => {
    if (!tableOpen) return;
    const controller = new AbortController();
    const accept = (data: GuestTables | null) => {
      if (controller.signal.aborted) return;
      const intent = consumeTableRequestIntent(window.location.search, venue.id, pub);
      if (intent && (!data?.open || (userId && handle))) clearTableAsk(intent.search);
      // Keep the guest's draft mounted if the pub pauses while they type.
      // A newly delivered request takes the guest back to the list, even if
      // this was a second request and the list was already populated.
      if (data && userId && handle) setDraft(current => {
        if (current?.key === tableKey) {
          return !current.editing && data.requests.some(row => !current.previous.includes(row.id)) ? null : current;
        }
        return data.open && !data.requests.length ? { key: tableKey, previous: [] } : null;
      });
      setTables({ key: tableKey, check, result: data });
    };
    if (!checkTables) queueMicrotask(() => accept({ open: false, requests: [] }));
    else if (!loading) {
      const url = `/api/table-requests?guest=1&venueId=${encodeURIComponent(venue.id)}${userId ? "&mine=1" : ""}`;
      const signal = compositeActionSignal([controller.signal, AbortSignal.timeout(10_000)]);
      void authedFetch(url, { signal }, { requiresIdentity: Boolean(userId) })
        .then(async response => {
          if (!response.ok) {
            discardBody(response);
            return null;
          }
          const data = await response.json() as GuestTables;
          return typeof data?.open === "boolean" && Array.isArray(data.requests) ? { ...data, open: TABLE_REQUESTS_LIVE && data.open } : null;
        })
        .then(accept, () => accept(null));
    }
    return () => controller.abort();
  }, [tableOpen, check, checkTables, tableKey, loading, userId, handle, venue.id, pub]);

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
              className="venueSheetStickyGhost"
              data-venue-summon=""
              aria-haspopup="dialog"
              aria-label={`${SUMMON_ACTION_LABEL} to ${venue.name}`}
              onClick={() => setSummonVenueId(venue.id)}
            >
              <Megaphone size={16} aria-hidden="true" />
              {SUMMON_ACTION_LABEL}
            </button>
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
                onClick={event => askForTable(event.currentTarget)}
              >
                <Users size={16} aria-hidden="true" />
                {TABLE_REQUEST_ACTION_LABEL}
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
      {tableOpen && !showForm ? (
        <TableSoonDialog origin={tableOrigin} key={tableKey} venue={venue} onClose={closeGate} data={result} onRequest={() => setDraft({ key: tableKey, previous: result?.requests.map(row => row.id) ?? [] })}
          onRefresh={refreshTables} checking={tables.check !== check} />
      ) : null}
      {tableOpen && showForm && !gateStatus && !loading ? (
        <TableRequestDialog
          origin={tableOrigin}
          key={tableKey}
          venue={venue}
          accepting={accepting}
          onEditing={editing => setDraft(current => current?.key === tableKey ? { ...current, editing } : current)}
          otherRequest={otherRequest}
          initialPartySize={initialPartySize}
          source={initialPartySize === undefined ? "sheet" : "pal"}
          onClose={closeGate}
        />
      ) : null}
      {summonOpen ? (
        <SummonMatesDialog key={`${venue.id}:${accountRevision}:${arrivalTime ?? ""}`} venue={venue} initialTime={arrivalTime} onClose={() => setSummonVenueId(null)} />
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
