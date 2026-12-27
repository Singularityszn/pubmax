"use client";

import Image from "next/image";
import MenuPriceList from "@/components/board/MenuPriceList";
import { currencyForVenueId, formatMoney } from "@/lib/formatGbp";
import type { ModeratorDrop } from "@/lib/pintDropsStore";

import SocialSafetyModeration from "./SocialSafetyModeration";
import DealPriceModeration from "./DealPriceModeration";
import SocialVideoModeration from "./SocialVideoModeration";
import VenuePhotoModeration, {
  type ModeratorVenuePhoto,
} from "./VenuePhotoModeration";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  ADMIN_SESSION_NOT_AUTHORISED_MESSAGE,
  ADMIN_SESSION_NOT_KEPT_MESSAGE,
  ADMIN_SESSION_UNCONFIRMED_MESSAGE,
  browserFetch,
  clearLegacyAdminTokenStorage,
  readAdminSessionState,
  type AdminSessionSubmitOutcome,
} from "@/lib/adminSessionClient";
import {
  adminAlert,
  adminStatus,
  type AdminNotice,
} from "@/lib/adminNotice";
import { discardBody } from "@/lib/responseBody";
import { errorMessageFrom, readApiJson } from "@/lib/apiErrorMessage";
import { MAP_DATA_REVISION } from "@/lib/mapDataRevision";
import type { MapSearchIndex } from "@/lib/mapSearchIndex";
import { venueMapUrl } from "@/lib/venueMapUrl";
import {
  COMMUNITY_VENUE_SIGNAL_LABELS,
  COMMUNITY_VENUE_SIGNAL_OPTIONS,
  isCommunityVenueSignalKey,
} from "@/lib/communityVenueSignals";
import SiteNav from "@/components/nav/SiteNav";
import { moveTablistFocus } from "@/components/ui/tabs";
import AdminSessionEntry from "./AdminSessionEntry";
import VenueCorrectionModeration from "./VenueCorrectionModeration";
import BillCheckModeration from "./BillCheckModeration";
import { EmptyQueue, readQueue, rowsRead, type QueueStates } from "./moderationQueues";
import { NO_BUSY_ROWS, withRow, withoutRow, type BusyRows } from "./busyRows";
import VenueSubmissionModeration, { type AdminRequest } from "./VenueSubmissionModeration";

import "./admin.css";
import AccountActivitySection from "./AccountActivitySection";
import type { AccountActivityMetrics } from "@/lib/accountActivity.server";


// Community observations share one API queue. A price carries a figure and
// drink category; a venue signal carries its question and categorical answer.
// The moderator must see the shape before deciding whether to hide it.
type ModeratorCommunityPrice = {
  id: string;
  venueId: string;
  submittedAt: number;
  hidden: boolean;
  reportCount: number;
  reportedAt?: number;
  reportReason?: string;
  moderatorNote?: string;
  kind: "price" | "signal";
  drinkCategory?: string;
  priceGbp?: number;
  signalKey?: string;
  signalValue?: string;
};

function communityObservationText(row: ModeratorCommunityPrice): string {
  if (row.kind === "price") {
    const category = row.drinkCategory ?? "Unknown drink";
    return row.priceGbp == null
      ? category
      : `${category} · ${formatMoney(row.priceGbp, currencyForVenueId(row.venueId))}`;
  }
  if (!isCommunityVenueSignalKey(row.signalKey)) return "Venue signal";
  const option = COMMUNITY_VENUE_SIGNAL_OPTIONS[row.signalKey].find(
    (candidate) => candidate.value === row.signalValue,
  );
  return `${COMMUNITY_VENUE_SIGNAL_LABELS[row.signalKey]}: ${option?.label ?? "Unknown"}`;
}

export function moderatorReportEvidence(
  verifiedCount: number | undefined,
  reportedAt: string | undefined,
): { verifiedCount: number; hasEvidence: boolean } {
  return {
    verifiedCount: Math.max(verifiedCount ?? 0, 0),
    hasEvidence: Boolean(reportedAt),
  };
}

// Moderator comment DTO as returned by GET /api/admin/comments?status=hidden.
// Carries status + the drop it belongs to; never actor_hash.
type ModeratorComment = {
  id: string;
  pintDropId: string;
  handle: string;
  body: string;
  status: string;
  createdAt: string;
};

// Moderator visit-report row as returned by GET /api/visit-reports?status=reported
// and ?status=hidden. The full row minus nothing (report + decision metadata ride
// along for the reviewer, so a hidden row carries the identity to restore it).
type ModeratorVisitReport = {
  id: string;
  venueId: string;
  handle: string;
  visitedAt: string;
  busyness: string | null;
  noise: string | null;
  seating: string | null;
  serviceWait: string | null;
  note: string;
  reportReason?: string;
  reportCount?: number;
  reportedAt?: string;
  moderatedAt?: string;
  moderatorNote?: string;
};

// Moderator owned-avatar row as returned by GET /api/admin/profile-avatars
// ?status=reported|hidden. Reporter actor hashes never ride along.
export type ModeratorProfileAvatar = {
  handle: string;
  profileId: string;
  generation: string;
  moderationState: string;
  reportCount: number;
  reportedAt?: string;
  reportReason?: string;
  moderatedAt?: string;
  moderatorNote?: string;
  previewUrl?: string;
};

export type ModeratorProfileCover = {
  id: string;
  profileId: string;
  handle: string;
  position: number;
  generation: string;
  moderationState: string;
  reportCount: number;
  reportedAt?: string;
  reportReason?: string;
  moderatedAt?: string;
  moderatorNote?: string;
  previewUrl?: string;
  rotationOnly: boolean;
  coverId?: string;
};

/** Turn the profile mirror row into the same cover queue shape as a rotation row. */
export function profileCoverFromAvatar(avatar: ModeratorProfileAvatar): ModeratorProfileCover {
  return {
    id: `profile-cover:${avatar.profileId}`,
    profileId: avatar.profileId,
    handle: avatar.handle,
    position: 1,
    generation: avatar.generation,
    moderationState: avatar.moderationState,
    reportCount: avatar.reportCount,
    ...(avatar.reportedAt ? { reportedAt: avatar.reportedAt } : {}),
    ...(avatar.reportReason ? { reportReason: avatar.reportReason } : {}),
    ...(avatar.moderatedAt ? { moderatedAt: avatar.moderatedAt } : {}),
    ...(avatar.moderatorNote ? { moderatorNote: avatar.moderatorNote } : {}),
    ...(avatar.previewUrl ? { previewUrl: avatar.previewUrl } : {}),
    rotationOnly: false,
  };
}

export function mergeProfileCoverQueue(avatars: ModeratorProfileAvatar[], covers: ModeratorProfileCover[]): ModeratorProfileCover[] {
  return [
    ...avatars.filter((avatar) => !covers.some((cover) =>
      cover.profileId === avatar.profileId && cover.generation === avatar.generation,
    )).map(profileCoverFromAvatar),
    ...covers.map((cover) => ({ ...cover, coverId: cover.id })),
  ];
}

type AdminTab =
  | "moderation"
  | "bills"
  | "operators"
  | "pubs"
  | "corrections";

const ADMIN_TABS: ReadonlyArray<{ key: AdminTab; label: string }> = [
  { key: "moderation", label: "Moderation" },
  { key: "bills", label: "Bills" },
  { key: "operators", label: "Operators" },
  { key: "pubs", label: "Added pubs" },
  { key: "corrections", label: "Corrections" },
];

function AdminTabs({ tab, onSelect }: { tab: AdminTab; onSelect: (next: AdminTab) => void }) {
  return (
    <div className="admin-tabs" role="tablist" aria-label="Admin sections">
      {ADMIN_TABS.map(({ key, label }) => (
        <button
          key={key}
          type="button"
          role="tab"
          className={tab === key ? "admin-tab active" : "admin-tab"}
          aria-selected={tab === key}
          tabIndex={tab === key ? 0 : -1}
          onKeyDown={(event) => moveTablistFocus(event)}
          onClick={() => onSelect(key)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

// Operator rail (Wayfinder 3.5) review DTOs, as returned by the moderator GETs.
type OperatorClaimRow = {
  id: string;
  venueId: string;
  /** The pub's name as the server reads it, or null when it cannot. */
  venueName?: string | null;
  verificationState: "pending" | "verified" | "rejected" | "revoked";
  evidenceKind: "email-domain" | "phone" | "document";
  evidenceNote: string;
  createdAt: string;
};

type OperatorProposalRow = {
  id: string;
  venueId: string;
  type: "correction" | "event" | "offer" | "response";
  payload: { title?: string; body?: string; field?: string; startsAt?: string };
  status: "pending" | "accepted" | "declined";
  createdAt: string;
};

type AdminQueue =
  | "reportedDrops"
  | "hiddenDrops"
  | "communityPrices"
  | "comments"
  | "reportedVisits"
  | "hiddenVisits"
  | "reportedPhotos"
  | "hiddenPhotos"
  | "reportedAvatars"
  | "hiddenAvatars"
  | "reportedCovers"
  | "hiddenCovers"
  | "operatorClaims"
  | "operatorProposals";

const SESSION_FETCH: RequestInit = { credentials: "include" };

type AdminRetryResult =
  | { kind: "response"; response: Response }
  | { kind: "session-expired" };

// Both admin doors spend the same route, so both ask the same question: a 200
// from the POST is not a session, only a cookie the browser may have dropped.
async function establishSession(): Promise<AdminSessionSubmitOutcome> {
  const state = await readAdminSessionState(browserFetch);
  if (state === "authenticated") return { status: "open" };
  if (state === "anonymous") {
    return { status: "refused", message: ADMIN_SESSION_NOT_AUTHORISED_MESSAGE };
  }
  return { status: "refused", message: ADMIN_SESSION_UNCONFIRMED_MESSAGE };
}

async function fetchVenueNames(): Promise<Map<string, string>> {
  // Moderation can fall back to IDs. Never fetch every city if the index is down.
  const response = await fetch(`/data/map-search-index.json?v=${encodeURIComponent(MAP_DATA_REVISION)}`, {
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) {
    discardBody(response);
    return new Map();
  }
  const { venues } = await response.json() as MapSearchIndex;
  return new Map(venues.map(({ id, name }) => [id, name]));
}

function coverRows(body: Record<string, unknown>): ModeratorProfileCover[] | null {
  const { avatars, rotationCovers } = body as { avatars?: ModeratorProfileAvatar[]; rotationCovers?: ModeratorProfileCover[] };
  return Array.isArray(avatars) ? mergeProfileCoverQueue(avatars, rotationCovers ?? []) : null;
}

function PintDropModerationSection({
  status,
  drops,
  venueNames,
  pendingIds,
  onDecide,
}: {
  status: "reported" | "hidden";
  drops: ModeratorDrop[];
  venueNames: Map<string, string>;
  pendingIds: BusyRows;
  onDecide: (id: string, action: "restore" | "keep_hidden") => void;
}) {
  if (drops.length === 0) return null;
  return (
    <>
      <h3 className="admin-section">{status === "reported" ? "Reported" : "Hidden"} Pint Drops</h3>
      <div className="admin-list">
        {drops.map((drop) => {
          const evidence = moderatorReportEvidence(drop.reportCount, drop.reportedAt);
          return (
            <article className="admin-card" key={drop.id}>
              <div className="admin-card-head">
                <span className="admin-handle">{drop.handle}</span>
                {drop.priceGbp != null ? (
                  <span className="admin-price">{formatMoney(drop.priceGbp, currencyForVenueId(drop.venueId))}</span>
                ) : null}
              </div>
              <div className="admin-venue">
                <span className="admin-venue-name">{venueNames.get(drop.venueId) ?? drop.venueId}</span>
                <Link<string> className="admin-venue-link" href={venueMapUrl(drop.venueId)}>
                  View on map
                </Link>
              </div>
              {drop.menuPrices ? <MenuPriceList prices={drop.menuPrices} /> : null}
              {drop.passedDownNote ? <p className="admin-note">{drop.passedDownNote}</p> : null}
              <div className="admin-meta">
                {drop.era ? <span>Era: {drop.era}</span> : null}
                {drop.reportReason ? (
                  <span className="admin-report">Reason: {drop.reportReason}</span>
                ) : null}
                <span className="admin-report">Verified reports: {evidence.verifiedCount}</span>
                {evidence.hasEvidence ? (
                  <span className="admin-report">Report evidence received</span>
                ) : null}
                {drop.reportedAt ? (
                  <span>Reported: {new Date(drop.reportedAt).toLocaleString()}</span>
                ) : null}
              </div>
              {drop.pintPhotoUrl || drop.venuePhotoUrl ? (
                <div className="admin-photos">
                  {drop.pintPhotoUrl ? (
                    <Image
                      src={drop.pintPhotoUrl}
                      alt={`Pint photo reported from ${drop.handle}`}
                      width={96}
                      height={96}
                      unoptimized
                    />
                  ) : null}
                  {drop.venuePhotoUrl ? (
                    <Image
                      src={drop.venuePhotoUrl}
                      alt={`Venue photo reported from ${drop.handle}`}
                      width={96}
                      height={96}
                      unoptimized
                    />
                  ) : null}
                </div>
              ) : null}
              <div className="admin-actions">
                <button
                  className="admin-btn admin-restore"
                  onClick={() => onDecide(drop.id, "restore")}
                  disabled={pendingIds.has(drop.id)}
                >
                  {pendingIds.has(drop.id) ? "Working…" : status === "reported" ? "Keep visible" : "Restore"}
                </button>
                <button
                  className="admin-btn admin-keep"
                  onClick={() => onDecide(drop.id, "keep_hidden")}
                  disabled={pendingIds.has(drop.id)}
                >
                  {pendingIds.has(drop.id) ? "Working…" : status === "reported" ? "Hide" : "Keep hidden"}
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}

export default function AdminClient({ activityMetrics, closedVenueNames }: {
  activityMetrics?: AccountActivityMetrics | null;
  closedVenueNames?: [string, string][];
}) {
  const [sessionEstablished, setSessionEstablished] = useState(false);
  const [illegalCategories, setIllegalCategories] = useState<Record<string, string>>({});
  const [sessionRecoveryNeeded, setSessionRecoveryNeeded] = useState(false);
  const [tab, setTab] = useState<AdminTab>("moderation");
  const [reportedDrops, setReportedDrops] = useState<ModeratorDrop[]>([]);
  const [drops, setDrops] = useState<ModeratorDrop[]>([]);
  const [reportedCommunityPrices, setReportedCommunityPrices] = useState<
    ModeratorCommunityPrice[]
  >([]);
  const [hiddenCommunityPrices, setHiddenCommunityPrices] = useState<
    ModeratorCommunityPrice[]
  >([]);
  const [venueNames, setVenueNames] = useState(() => new Map(closedVenueNames));
  const namesRequested = useRef(false);
  const [comments, setComments] = useState<ModeratorComment[]>([]);
  const [visitReports, setVisitReports] = useState<ModeratorVisitReport[]>([]);
  const [hiddenVisitReports, setHiddenVisitReports] = useState<ModeratorVisitReport[]>([]);
  const [reportedPhotos, setReportedPhotos] = useState<ModeratorVenuePhoto[]>([]);
  const [hiddenPhotos, setHiddenPhotos] = useState<ModeratorVenuePhoto[]>([]);
  const [reportedAvatars, setReportedAvatars] = useState<ModeratorProfileAvatar[]>([]);
  const [hiddenAvatars, setHiddenAvatars] = useState<ModeratorProfileAvatar[]>([]);
  const [reportedCovers, setReportedCovers] = useState<ModeratorProfileCover[]>([]);
  const [hiddenCovers, setHiddenCovers] = useState<ModeratorProfileCover[]>([]);
  const [queueStates, setQueueStates] = useState<QueueStates<AdminQueue>>({});
  const fullLoadInFlight = useRef(false);
  const [message, setMessage] = useState<AdminNotice | null>(null);
  const [communityPriceMessage, setCommunityPriceMessage] = useState<AdminNotice | null>(null);
  const [loading, setLoading] = useState(false);
  const [pendingIds, setPendingIds] = useState<BusyRows>(NO_BUSY_ROWS);
  const [communityPriceLoading, setCommunityPriceLoading] = useState(false);
  const [communityPricePendingId, setCommunityPricePendingId] = useState<string | null>(null);

  // Operator rail (Wayfinder 3.5) — pending claims + proposals review.
  const [operatorClaims, setOperatorClaims] = useState<OperatorClaimRow[]>([]);
  const [operatorProposals, setOperatorProposals] = useState<OperatorProposalRow[]>([]);
  const [operatorLoading, setOperatorLoading] = useState(false);
  const [operatorMsg, setOperatorMsg] = useState<AdminNotice | null>(null);
  const [operatorActionIds, setOperatorActionIds] = useState<BusyRows>(NO_BUSY_ROWS);

  useEffect(() => {
    clearLegacyAdminTokenStorage();
  }, []);

  const ensureAdminSession = useCallback(
    async (force = false): Promise<AdminSessionSubmitOutcome> => {
      if (sessionEstablished && !force) return { status: "open" };
      const outcome = await establishSession();
      setSessionEstablished(outcome.status === "open");
      setSessionRecoveryNeeded(outcome.status !== "open");
      return outcome;
    },
    [sessionEstablished],
  );

  const retryWithFreshSession = useCallback(async (request: () => Promise<Response>): Promise<AdminRetryResult> => {
    const res = await request();
    if (res.status !== 403) return { kind: "response", response: res };
    setSessionEstablished(false);
    const session = await ensureAdminSession(true);
    if (session.status !== "open") {
      if (
        session.message === ADMIN_SESSION_NOT_KEPT_MESSAGE ||
        session.message === ADMIN_SESSION_NOT_AUTHORISED_MESSAGE
      ) {
        discardBody(res);
        return { kind: "session-expired" };
      }
      return { kind: "response", response: res };
    }
    return { kind: "response", response: await request() };
  }, [ensureAdminSession]);

  // The added-pubs lane asks through the same session door as every queue here;
  // null is a session that could not be reopened.
  const adminRequest = useCallback<AdminRequest>(async (path, init) => {
    const session = await ensureAdminSession();
    if (session.status !== "open") return null;
    const result = await retryWithFreshSession(() => fetch(path, { ...SESSION_FETCH, ...init }));
    return result.kind === "response" ? result.response : null;
  }, [ensureAdminSession, retryWithFreshSession]);

  const loadCommunityPriceQueues = useCallback(
    async (authenticatedSession?: AdminSessionSubmitOutcome): Promise<ModeratorCommunityPrice[] | null> => {
      setCommunityPriceLoading(true);
      setCommunityPriceMessage(null);
      let state: "ready" | "failed" = "failed";
      try {
        const session = authenticatedSession ?? (await ensureAdminSession());
        if (session.status !== "open") {
          setCommunityPriceMessage(adminAlert(session.message));
          return null;
        }

        const retryResult = await retryWithFreshSession(() =>
          fetch("/api/admin/community-prices", SESSION_FETCH),
        );
        if (retryResult.kind === "session-expired") {
          setCommunityPriceMessage(adminAlert("Not authorised. Check the admin token."));
          return null;
        }
        const res = retryResult.response;
        if (res.status === 403) {
          discardBody(res);
          setCommunityPriceMessage(adminAlert("Not authorised. Check the admin token."));
          return null;
        }
        if (!res.ok) {
          discardBody(res);
          setCommunityPriceMessage(adminAlert("Could not load community prices."));
          return null;
        }

        const body = (await res.json()) as {
          prices?: ModeratorCommunityPrice[];
          degraded?: boolean;
        };
        if (body.degraded) {
          setCommunityPriceMessage(adminAlert("Could not load community prices."));
          return null;
        }
        const prices = Array.isArray(body.prices) ? body.prices : [];
        setReportedCommunityPrices(prices.filter((price) => !price.hidden));
        setHiddenCommunityPrices(prices.filter((price) => price.hidden));
        state = "ready";
        return prices;
      } catch {
        setCommunityPriceMessage(adminAlert("Could not reach the server."));
        return null;
      } finally {
        setQueueStates((current) => ({ ...current, communityPrices: state }));
        setCommunityPriceLoading(false);
      }
    },
    [ensureAdminSession, retryWithFreshSession],
  );

  const ensureVenueNames = useCallback(async (hasRows: boolean) => {
    if (!hasRows || namesRequested.current) return;
    namesRequested.current = true;
    try {
      const names = await fetchVenueNames();
      if (names.size) setVenueNames((existing) => new Map([...existing, ...names]));
      else namesRequested.current = false;
    } catch {
      namesRequested.current = false;
    }
  }, []);

  const load = useCallback(async (forceSession = false) => {
    if (fullLoadInFlight.current) return;
    fullLoadInFlight.current = true;
    setLoading(true);
    setMessage(null);
    try {
      const session = await ensureAdminSession(forceSession);
      if (session.status !== "open") {
        setReportedDrops([]);
        setDrops([]);
        setComments([]);
        setQueueStates({});
        setMessage(adminAlert(session.message));
        return;
      }

      // Each queue answers for itself: one that could not be read says so, and
      // never stops the others or passes for an empty one.
      const queue = <T,>(path: string, rowsOf: (body: Record<string, unknown>) => unknown) =>
        readQueue<T>(fetch(path, SESSION_FETCH), rowsOf);
      const communityPrices = await loadCommunityPriceQueues(session);
      const [reported, hidden, hiddenComments, visits, visitsHidden, photos, photosHidden, avatars, avatarsHidden, covers, coversHidden] =
        await Promise.all([
          queue<ModeratorDrop>("/api/pint-drops?status=reported", (body) => body.drops),
          queue<ModeratorDrop>("/api/pint-drops?status=hidden", (body) => body.drops),
          queue<ModeratorComment>("/api/admin/comments?status=hidden", (body) => body.comments),
          queue<ModeratorVisitReport>("/api/visit-reports?status=reported", (body) => body.reports),
          queue<ModeratorVisitReport>("/api/visit-reports?status=hidden", (body) => body.reports),
          queue<ModeratorVenuePhoto>("/api/venue-photos?status=reported", (body) => body.photos),
          queue<ModeratorVenuePhoto>("/api/venue-photos?status=hidden", (body) => body.photos),
          queue<ModeratorProfileAvatar>("/api/admin/profile-avatars?status=reported", (body) => body.avatars),
          queue<ModeratorProfileAvatar>("/api/admin/profile-avatars?status=hidden", (body) => body.avatars),
          queue<ModeratorProfileCover>("/api/admin/profile-avatars?status=reported&slot=cover", coverRows),
          queue<ModeratorProfileCover>("/api/admin/profile-avatars?status=hidden&slot=cover", coverRows),
        ]);
      setReportedDrops(rowsRead(reported));
      setDrops(rowsRead(hidden));
      setComments(rowsRead(hiddenComments));
      setVisitReports(rowsRead(visits));
      setHiddenVisitReports(rowsRead(visitsHidden));
      setReportedPhotos(rowsRead(photos));
      setHiddenPhotos(rowsRead(photosHidden));
      setReportedAvatars(rowsRead(avatars));
      setHiddenAvatars(rowsRead(avatarsHidden));
      setReportedCovers(rowsRead(covers));
      setHiddenCovers(rowsRead(coversHidden));
      setQueueStates((current) => ({
        ...current,
        reportedDrops: reported.status,
        hiddenDrops: hidden.status,
        comments: hiddenComments.status,
        reportedVisits: visits.status,
        hiddenVisits: visitsHidden.status,
        reportedPhotos: photos.status,
        hiddenPhotos: photosHidden.status,
        reportedAvatars: avatars.status,
        hiddenAvatars: avatarsHidden.status,
        reportedCovers: covers.status,
        hiddenCovers: coversHidden.status,
      }));
      const statuses = [reported, hidden, hiddenComments, visits, visitsHidden, photos, photosHidden, avatars, avatarsHidden, covers, coversHidden]
        .map((read) => read.status);
      if (statuses.includes("denied")) setMessage(adminAlert("Not authorised. Check the admin token."));
      else if (statuses.includes("failed")) setMessage(adminAlert("Some queues could not be loaded."));
      else if (rowsRead(reported).length + rowsRead(hidden).length === 0) setMessage(adminStatus("No reported drops in the queue."));
      // Names are best-effort, so a dataset failure never blocks moderation.
      void ensureVenueNames(
        [communityPrices ?? [], ...[reported, hidden, visits, visitsHidden].map((read) => rowsRead<unknown>(read))]
          .some((rows) => rows.length > 0),
      );
    } catch {
      setReportedDrops([]);
      setDrops([]);
      setMessage(adminAlert("Could not reach the server."));
    } finally {
      fullLoadInFlight.current = false;
      setLoading(false);
    }
  }, [
    ensureAdminSession,
    ensureVenueNames,
    loadCommunityPriceQueues,
  ]);

  const decideComment = useCallback(async (id: string, action: "restore" | "keep_hidden") => {
    setPendingIds(withRow(id));
    setMessage(null);
    try {
      const res = await fetch("/api/admin/comments", {
        ...SESSION_FETCH,
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, id }),
      });
      if (res.status === 403) {
        discardBody(res);
        setMessage(adminAlert("Not authorised. Check the admin token."));
        return;
      }
      if (!res.ok) {
        discardBody(res);
        setMessage(adminAlert("Action failed. Try again."));
        return;
      }
      // Decided comments leave the hidden queue either way.
      setComments((current) => current.filter((c) => c.id !== id));
      setMessage(adminStatus(action === "restore" ? "Comment restored." : "Comment kept hidden."));
    } catch {
      setMessage(adminAlert("Could not reach the server."));
    } finally {
      setPendingIds(withoutRow(id));
    }
  }, []);

  // A decision moves the row between the two Visit Report lanes rather than
  // dropping it: a hide lands in the hidden lane so it can be put straight back,
  // and a restore returns it to public reads and leaves both lanes.
  const decideVisitReport = useCallback(
    async (report: ModeratorVisitReport, action: "restore" | "hide", lane: "reported" | "hidden") => {
      setPendingIds(withRow(report.id));
      setMessage(null);
      try {
        const res = await fetch("/api/visit-reports", {
          ...SESSION_FETCH,
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action, id: report.id }),
        });
        if (res.status === 403) {
          discardBody(res);
          setMessage(adminAlert("Not authorised. Check the admin token."));
          return;
        }
        if (!res.ok) {
          discardBody(res);
          setMessage(adminAlert("Action failed. Try again."));
          return;
        }
        setVisitReports((current) => current.filter((v) => v.id !== report.id));
        setHiddenVisitReports((current) => {
          const without = current.filter((v) => v.id !== report.id);
          return action === "hide" ? [report, ...without] : without;
        });
        setMessage(
          adminStatus(
            action === "hide"
              ? "Visit report hidden."
              : lane === "hidden"
                ? "Visit report restored."
                : "Visit report kept visible.",
          ),
        );
      } catch {
        setMessage(adminAlert("Could not reach the server."));
      } finally {
        setPendingIds(withoutRow(report.id));
      }
    },
    [],
  );

  // Same two-lane shape for wall photos. Hiding takes the photo off the wall,
  // the pages and the author's cap count together, and never deletes the row,
  // its bytes or its report trail - so restore is a real way back.
  const decideVenuePhoto = useCallback(
    async (photo: ModeratorVenuePhoto, action: "restore" | "hide", lane: "reported" | "hidden", category?: string) => {
      setPendingIds(withRow(photo.id));
      setMessage(null);
      try {
        const res = await fetch("/api/venue-photos", {
          ...SESSION_FETCH,
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action, id: photo.id, ...(action === "hide" ? { category } : {}) }),
        });
        if (res.status === 403) {
          discardBody(res);
          setMessage(adminAlert("Not authorised. Check the admin token."));
          return;
        }
        if (!res.ok) {
          discardBody(res);
          setMessage(adminAlert("Action failed. Try again."));
          return;
        }
        setReportedPhotos((current) => current.filter((p) => p.id !== photo.id));
        setHiddenPhotos((current) => {
          const without = current.filter((p) => p.id !== photo.id);
          return action === "hide" ? [photo, ...without] : without;
        });
        setMessage(
          adminStatus(
            action === "hide"
              ? "Photo hidden."
              : lane === "hidden"
                ? "Photo restored to the wall."
                : "Photo kept on the wall.",
          ),
        );
      } catch {
        setMessage(adminAlert("Could not reach the server."));
      } finally {
        setPendingIds(withoutRow(photo.id));
      }
    },
    [],
  );

  // Same two-lane shape for owned profile avatars: hide lands in the hidden
  // lane so it can go straight back; keep-visible / restore leave the queues.
  const decideProfileAvatar = useCallback(
    async (
      avatar: ModeratorProfileAvatar,
      action: "restore" | "hide",
      lane: "reported" | "hidden",
    ) => {
      setPendingIds(withRow(avatar.profileId));
      setMessage(null);
      try {
        const res = await fetch("/api/admin/profile-avatars", {
          ...SESSION_FETCH,
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action, handle: avatar.handle, ...(action === "hide" ? { category: illegalCategories[avatar.profileId] } : {}) }),
        });
        if (res.status === 403) {
          discardBody(res);
          setMessage(adminAlert("Not authorised. Check the admin token."));
          return;
        }
        if (!res.ok) {
          discardBody(res);
          setMessage(adminAlert("Action failed. Try again."));
          return;
        }
        setReportedAvatars((current) => current.filter((a) => a.handle !== avatar.handle));
        setHiddenAvatars((current) => {
          const without = current.filter((a) => a.handle !== avatar.handle);
          return action === "hide"
            ? [{ ...avatar, moderationState: "hidden" }, ...without]
            : without;
        });
        setMessage(
          adminStatus(
            action === "hide"
              ? "Profile picture hidden."
              : lane === "hidden"
                ? "Profile picture restored."
                : "Profile picture kept visible.",
          ),
        );
      } catch {
        setMessage(adminAlert("Could not reach the server."));
      } finally {
        setPendingIds(withoutRow(avatar.profileId));
      }
    },
    [illegalCategories],
  );

  const decideProfileCover = useCallback(
    async (
      cover: ModeratorProfileCover,
      action: "restore" | "hide",
      lane: "reported" | "hidden",
    ) => {
      setPendingIds(withRow(cover.id));
      setMessage(null);
      try {
        const res = await fetch("/api/admin/profile-avatars", {
          ...SESSION_FETCH,
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action,
            handle: cover.handle,
            slot: "cover",
            ...(cover.coverId ? { coverId: cover.coverId } : {}),
            ...(action === "hide" ? { category: illegalCategories[cover.id] } : {}),
          }),
        });
        if (res.status === 403) {
          discardBody(res);
          setMessage(adminAlert("Not authorised. Check the admin token."));
          return;
        }
        if (!res.ok) {
          discardBody(res);
          setMessage(adminAlert("Action failed. Try again."));
          return;
        }
        setReportedCovers((current) => current.filter((row) => row.id !== cover.id));
        setHiddenCovers((current) => {
          const without = current.filter((row) => row.id !== cover.id);
          return action === "hide"
            ? [{ ...cover, moderationState: "hidden" }, ...without]
            : without;
        });
        setMessage(
          adminStatus(
            action === "hide"
              ? "Cover photo hidden."
              : lane === "hidden"
                ? "Cover photo restored."
                : "Cover photo kept visible.",
          ),
        );
      } catch {
        setMessage(adminAlert("Could not reach the server."));
      } finally {
        setPendingIds(withoutRow(cover.id));
      }
    },
    [illegalCategories],
  );

  const decide = useCallback(async (id: string, action: "restore" | "keep_hidden") => {
    setPendingIds(withRow(id));
    setMessage(null);
    try {
      const res = await fetch("/api/pint-drops", {
        ...SESSION_FETCH,
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, id }),
      });
      if (res.status === 403) {
        discardBody(res);
        setMessage(adminAlert("Not authorised. Check the admin token."));
        return;
      }
      if (!res.ok) {
        discardBody(res);
        setMessage(adminAlert("Action failed. Try again."));
        return;
      }
      // Decided drops leave the queue either way (restore → visible,
      // keep_hidden → reviewed), so drop them from the list.
      setReportedDrops((current) => current.filter((d) => d.id !== id));
      setDrops((current) => current.filter((d) => d.id !== id));
      setMessage(adminStatus(action === "restore" ? "Pint Drop restored." : "Pint Drop kept hidden."));
    } catch {
      setMessage(adminAlert("Could not reach the server."));
    } finally {
      setPendingIds(withoutRow(id));
    }
  }, []);

  const decideCommunityPrice = useCallback(
    async (row: ModeratorCommunityPrice, action: "hide" | "restore" | "reconcile") => {
      setCommunityPricePendingId(row.id);
      setCommunityPriceMessage(null);
      try {
        const retryResult = await retryWithFreshSession(() =>
          fetch("/api/admin/community-prices", {
            ...SESSION_FETCH,
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ action, id: row.id }),
          }),
        );
        if (retryResult.kind === "session-expired") {
          setCommunityPriceMessage(adminAlert("Not authorised. Check the admin token."));
          return;
        }
        const res = retryResult.response;
        if (res.status === 403) {
          discardBody(res);
          setCommunityPriceMessage(adminAlert("Not authorised. Check the admin token."));
          return;
        }
        if (!res.ok) {
          const payload = await readApiJson(res);
          discardBody(res);
          setCommunityPriceMessage(
            adminAlert(errorMessageFrom(payload, "Action failed. Try again.")),
          );
          return;
        }
        discardBody(res);

        if (action === "reconcile") {
          const refreshed = await loadCommunityPriceQueues();
          setCommunityPriceMessage(
            refreshed === null
              ? adminAlert("Price trust updated. Refresh unavailable. Reload to confirm.")
              : adminStatus("Price trust updated."),
          );
          return;
        }

        // Refresh only this queue. Pint Drops, Visit Reports and other admin
        // lanes keep their current state while the observation moves.
        const nextReported = action === "restore" ? { ...row, hidden: false } : null;
        const nextHidden = action === "hide" ? { ...row, hidden: true } : null;
        setReportedCommunityPrices((current) =>
          action === "restore"
            ? [nextReported!, ...current.filter((item) => item.id !== row.id)]
            : current.filter((item) => item.id !== row.id),
        );
        setHiddenCommunityPrices((current) =>
          action === "hide"
            ? [nextHidden!, ...current.filter((item) => item.id !== row.id)]
            : current.filter((item) => item.id !== row.id),
        );
        const refreshed = await loadCommunityPriceQueues();
        setCommunityPriceMessage(
          refreshed === null
            ? adminAlert(
                `${action === "hide" ? "Community observation hidden" : "Community observation restored"}. Refresh unavailable. Reload to confirm.`,
              )
            : adminStatus(
                action === "hide"
                  ? "Community observation hidden."
                  : "Community observation restored.",
              ),
        );
      } catch {
        setCommunityPriceMessage(adminAlert("Could not reach the server."));
      } finally {
        setCommunityPricePendingId(null);
      }
    },
    [loadCommunityPriceQueues, retryWithFreshSession],
  );

  // ── Operator rail review (Wayfinder 3.5) ─────────────────────────────────────
  const loadOperators = useCallback(async () => {
    setOperatorLoading(true);
    setOperatorMsg(null);
    let states: QueueStates<AdminQueue> = { operatorClaims: "failed", operatorProposals: "failed" };
    try {
      const session = await ensureAdminSession();
      if (session.status !== "open") {
        setOperatorClaims([]);
        setOperatorProposals([]);
        setOperatorMsg(adminAlert(session.message));
        return;
      }
      const [claimsResult, proposalsResult] = await Promise.all([
        retryWithFreshSession(() =>
          fetch("/api/venue-operators/claim?state=pending", SESSION_FETCH),
        ),
        retryWithFreshSession(() =>
          fetch("/api/operator-proposals?status=pending", SESSION_FETCH),
        ),
      ]);
      if (claimsResult.kind === "session-expired" || proposalsResult.kind === "session-expired") {
        setOperatorClaims([]);
        setOperatorProposals([]);
        setOperatorMsg(adminAlert("Not authorised. Check the admin token."));
        return;
      }
      const claimsRes = claimsResult.response;
      const proposalsRes = proposalsResult.response;
      if (claimsRes.status === 403 || proposalsRes.status === 403) {
        setOperatorClaims([]);
        setOperatorProposals([]);
        setOperatorMsg(adminAlert("Not authorised. Check the admin token."));
        return;
      }
      const claims = await readQueue<OperatorClaimRow>(Promise.resolve(claimsRes), (body) => body.claims);
      const proposals = await readQueue<OperatorProposalRow>(Promise.resolve(proposalsRes), (body) => body.proposals);
      setOperatorClaims(rowsRead(claims));
      setOperatorProposals(rowsRead(proposals));
      states = { operatorClaims: claims.status, operatorProposals: proposals.status };
    } catch {
      setOperatorClaims([]);
      setOperatorProposals([]);
      setOperatorMsg(adminAlert("Could not reach the server."));
    } finally {
      setQueueStates((current) => ({ ...current, ...states }));
      setOperatorLoading(false);
    }
  }, [ensureAdminSession, retryWithFreshSession]);

  const decideOperatorClaim = useCallback(
    async (id: string, action: "verify" | "reject" | "revoke") => {
      setOperatorActionIds(withRow(id));
      setOperatorMsg(null);
      const createdAt = operatorClaims.find((claim) => claim.id === id)?.createdAt;
      try {
        const retryResult = await retryWithFreshSession(() =>
          fetch("/api/venue-operators/claim", {
            ...SESSION_FETCH,
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ action, id, createdAt }),
          }),
        );
        if (retryResult.kind === "session-expired") {
          setOperatorMsg(adminAlert("Not authorised. Check the admin token."));
          return;
        }
        const res = retryResult.response;
        if (res.status === 403) {
          discardBody(res);
          setOperatorMsg(adminAlert("Not authorised. Check the admin token."));
          return;
        }
        if (res.status === 409) {
          discardBody(res);
          await loadOperators();
          setOperatorMsg(adminAlert("That claim changed. Read it again before you decide."));
          return;
        }
        if (!res.ok) {
          discardBody(res);
          setOperatorMsg(adminAlert("Action failed. Try again."));
          return;
        }
        setOperatorClaims((current) => current.filter((c) => c.id !== id));
        setOperatorMsg(adminStatus(`Claim ${action === "verify" ? "approved" : action === "reject" ? "rejected" : "revoked"}.`));
      } catch {
        setOperatorMsg(adminAlert("Could not reach the server."));
      } finally {
        setOperatorActionIds(withoutRow(id));
      }
    },
    [loadOperators, operatorClaims, retryWithFreshSession],
  );

  const decideOperatorProposal = useCallback(
    async (id: string, action: "accept" | "decline") => {
      setOperatorActionIds(withRow(id));
      setOperatorMsg(null);
      try {
        const retryResult = await retryWithFreshSession(() =>
          fetch("/api/operator-proposals", {
            ...SESSION_FETCH,
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ action, id }),
          }),
        );
        if (retryResult.kind === "session-expired") {
          setOperatorMsg(adminAlert("Not authorised. Check the admin token."));
          return;
        }
        const res = retryResult.response;
        if (res.status === 403) {
          discardBody(res);
          setOperatorMsg(adminAlert("Not authorised. Check the admin token."));
          return;
        }
        if (!res.ok) {
          discardBody(res);
          setOperatorMsg(adminAlert("Action failed. Try again."));
          return;
        }
        setOperatorProposals((current) => current.filter((p) => p.id !== id));
        setOperatorMsg(adminStatus(action === "accept" ? "Proposal accepted." : "Proposal declined."));
      } catch {
        setOperatorMsg(adminAlert("Could not reach the server."));
      } finally {
        setOperatorActionIds(withoutRow(id));
      }
    },
    [retryWithFreshSession],
  );

  const dropsState = queueStates.reportedDrops === "ready" ? queueStates.hiddenDrops : queueStates.reportedDrops;

  return (
    <main id="main" className="admin">
      <SiteNav />

      <h1>Admin</h1>
      <p className="admin-sub">Review reports and claims.</p>
      <Link className="adminMapCallout" href="/map">
        Back to the map
      </Link>

      <AccountActivitySection metrics={activityMetrics} />

      <AdminTabs
        tab={tab}
        onSelect={(next) => {
          setTab(next);
          if (next === "operators") void loadOperators();
        }}
      />

      {tab === "moderation" ? (
        <>
          <div className="admin-bar">
            <button className="admin-btn" onClick={() => load()} disabled={loading}>
              {loading ? "Loading…" : "Load reported drops"}
            </button>
          </div>
          {message ? (
            <div className="admin-msg" role={message.tone}>
              {message.text}
            </div>
          ) : null}
          {sessionRecoveryNeeded ? (
            <AdminSessionEntry submitLabel="Resume moderation" onOpened={() => load(true)} />
          ) : null}

          <h2 className="admin-section" style={{ marginTop: 0, borderTop: "none", paddingTop: 0 }}>
            Pint Drop moderation
          </h2>
          <p className="admin-sub">
            Review reported community drops. Restore the good, keep the rest hidden.
          </p>

          {dropsState !== "ready" || (reportedDrops.length === 0 && drops.length === 0) ? (
            <EmptyQueue state={dropsState} subject="reported Pint Drops" busy={loading} onRetry={() => void load()}>
              <strong>Queue clear</strong>
              <span>
                Reported Pint Drops will appear here when a moderator review is needed.
              </span>
              <Link href="/map">Open the map</Link>
            </EmptyQueue>
          ) : null}

          <PintDropModerationSection
            status="reported"
            drops={reportedDrops}
            venueNames={venueNames}
            pendingIds={pendingIds}
            onDecide={decide}
          />
          <PintDropModerationSection
            status="hidden"
            drops={drops}
            venueNames={venueNames}
            pendingIds={pendingIds}
            onDecide={decide}
          />

          <DealPriceModeration sessionReady={sessionEstablished} />

          {/* ── Community observation moderation queue ─────────────────────── */}
          <h2 className="admin-section">Community Price moderation</h2>
          {communityPriceMessage ? (
            <div className="admin-msg" role={communityPriceMessage.tone}>
              {communityPriceMessage.text}
            </div>
          ) : null}

          <h3 className="admin-section">Reported Community Prices</h3>
          {reportedCommunityPrices.length === 0 ? (
            <EmptyQueue state={queueStates.communityPrices} subject="reported community prices" busy={communityPriceLoading} onRetry={() => void loadCommunityPriceQueues()}>
              <strong>No reported community prices</strong>
            </EmptyQueue>
          ) : (
            <div className="admin-list">
              {reportedCommunityPrices.map((row) => (
                <article
                  className="admin-card"
                  data-community-price-id={row.id}
                  key={row.id}
                >
                  <div className="admin-card-head">
                    <span className="admin-handle">
                      {row.kind === "price" ? "Community price" : "Venue signal"}
                    </span>
                    {row.kind === "price" && row.priceGbp != null ? (
                      <span className="admin-price">{formatMoney(row.priceGbp, currencyForVenueId(row.venueId))}</span>
                    ) : null}
                  </div>
                  <div className="admin-venue">
                    <span className="admin-venue-name">{venueNames.get(row.venueId) ?? row.venueId}</span>
                    <Link<string> className="admin-venue-link" href={venueMapUrl(row.venueId)}>
                      View on map
                    </Link>
                  </div>
                  <div className="admin-meta">
                    <span>{communityObservationText(row)}</span>
                    <span>Reports: {row.reportCount}</span>
                    <span>Submitted: {new Date(row.submittedAt).toLocaleString()}</span>
                    {row.reportReason ? (
                      <span className="admin-report">Reason: {row.reportReason}</span>
                    ) : null}
                    {row.reportedAt ? (
                      <span>Reported: {new Date(row.reportedAt).toLocaleString()}</span>
                    ) : null}
                  </div>
                  <div className="admin-actions">
                    {row.kind === "price" ? (
                      <button
                        className="admin-btn admin-keep"
                        onClick={() => void decideCommunityPrice(row, "reconcile")}
                        disabled={communityPricePendingId !== null || communityPriceLoading}
                      >
                        {communityPricePendingId === row.id
                          ? "Working…"
                          : "Retry trust update"}
                      </button>
                    ) : null}
                    <button
                      className="admin-btn admin-keep"
                      onClick={() => void decideCommunityPrice(row, "hide")}
                      disabled={communityPricePendingId !== null || communityPriceLoading}
                    >
                      {communityPricePendingId === row.id ? "Working…" : "Hide"}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}

          <h3 className="admin-section">Hidden Community Prices</h3>
          {hiddenCommunityPrices.length === 0 ? (
            <EmptyQueue state={queueStates.communityPrices} subject="hidden community prices" busy={communityPriceLoading} onRetry={() => void loadCommunityPriceQueues()}>
              <strong>No hidden community prices</strong>
            </EmptyQueue>
          ) : (
            <div className="admin-list">
              {hiddenCommunityPrices.map((row) => (
                <article
                  className="admin-card"
                  data-community-price-id={row.id}
                  key={row.id}
                >
                  <div className="admin-card-head">
                    <span className="admin-handle">
                      {row.kind === "price" ? "Community price" : "Venue signal"}
                    </span>
                    {row.kind === "price" && row.priceGbp != null ? (
                      <span className="admin-price">{formatMoney(row.priceGbp, currencyForVenueId(row.venueId))}</span>
                    ) : null}
                  </div>
                  <div className="admin-venue">
                    <span className="admin-venue-name">{venueNames.get(row.venueId) ?? row.venueId}</span>
                    <Link<string> className="admin-venue-link" href={venueMapUrl(row.venueId)}>
                      View on map
                    </Link>
                  </div>
                  <div className="admin-meta">
                    <span>{communityObservationText(row)}</span>
                    <span>Reports: {row.reportCount}</span>
                    <span>Submitted: {new Date(row.submittedAt).toLocaleString()}</span>
                    {row.reportReason ? (
                      <span className="admin-report">Reason: {row.reportReason}</span>
                    ) : null}
                    {row.reportedAt ? (
                      <span>Reported: {new Date(row.reportedAt).toLocaleString()}</span>
                    ) : null}
                  </div>
                  <div className="admin-actions">
                    {row.kind === "price" ? (
                      <button
                        className="admin-btn admin-keep"
                        onClick={() => void decideCommunityPrice(row, "reconcile")}
                        disabled={communityPricePendingId !== null || communityPriceLoading}
                      >
                        {communityPricePendingId === row.id
                          ? "Working…"
                          : "Retry trust update"}
                      </button>
                    ) : null}
                    <button
                      className="admin-btn admin-restore"
                      onClick={() => void decideCommunityPrice(row, "restore")}
                      disabled={communityPricePendingId !== null || communityPriceLoading}
                    >
                      {communityPricePendingId === row.id ? "Working…" : "Restore"}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}

          {/* ── Comment moderation queue (story 37) ─────────────────────────── */}
          <h2 className="admin-section">Hidden comments</h2>
          <p className="admin-sub">
            Review hidden Pint Drop comments. Restore the good, keep the rest hidden.
          </p>
          {comments.length === 0 ? (
            <EmptyQueue state={queueStates.comments} subject="hidden comments" busy={loading} onRetry={() => void load()}>
              <strong>No hidden comments</strong>
              <span>Hidden or reported comments will appear here for review.</span>
            </EmptyQueue>
          ) : (
            <div className="admin-list">
              {comments.map((c) => (
                <article className="admin-card" key={c.id}>
                  <div className="admin-card-head">
                    <span className="admin-handle">{c.handle}</span>
                    <span className="admin-report">{c.status}</span>
                  </div>
                  <p className="admin-note">{c.body}</p>
                  <div className="admin-meta">
                    <Link
                      className="admin-venue-link"
                      href={`/map?drop=${encodeURIComponent(c.pintDropId)}`}
                    >
                      View the Pint Drop
                    </Link>
                    <span>Posted: {new Date(c.createdAt).toLocaleString()}</span>
                  </div>
                  <div className="admin-actions">
                    <button
                      className="admin-btn admin-restore"
                      onClick={() => decideComment(c.id, "restore")}
                      disabled={pendingIds.has(c.id)}
                    >
                      {pendingIds.has(c.id) ? "Working…" : "Restore"}
                    </button>
                    <button
                      className="admin-btn admin-keep"
                      onClick={() => decideComment(c.id, "keep_hidden")}
                      disabled={pendingIds.has(c.id)}
                    >
                      {pendingIds.has(c.id) ? "Working…" : "Keep hidden"}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
          {/* ── Visit report moderation queue (Wayfinder 3.4) ───────────────── */}
          <h2 className="admin-section">Reported visit reports</h2>
          <p className="admin-sub">
            Check reported visit accounts. Keep the good visible, hide the rest.
          </p>
          {visitReports.length === 0 ? (
            <EmptyQueue state={queueStates.reportedVisits} subject="reported visit reports" busy={loading} onRetry={() => void load()}>
              <strong>No reported visit reports</strong>
              <span>Visit accounts appear here after a reader reports one.</span>
            </EmptyQueue>
          ) : (
            <div className="admin-list">
              {visitReports.map((v) => (
                <article className="admin-card" key={v.id}>
                  <div className="admin-card-head">
                    <span className="admin-handle">{v.handle}</span>
                    <span className="admin-report">{v.visitedAt}</span>
                  </div>
                  <div className="admin-venue">
                    <span className="admin-venue-name">{venueNames.get(v.venueId) ?? v.venueId}</span>
                    <Link<string> className="admin-venue-link" href={venueMapUrl(v.venueId)}>
                      View on map
                    </Link>
                  </div>
                  {v.note ? <p className="admin-note">{v.note}</p> : null}
                  <div className="admin-meta">
                    {v.busyness ? <span>Busyness: {v.busyness}</span> : null}
                    {v.noise ? <span>Noise: {v.noise}</span> : null}
                    {v.seating ? <span>Seating: {v.seating}</span> : null}
                    {v.serviceWait ? <span>Bar wait: {v.serviceWait}</span> : null}
                    {v.reportReason ? (
                      <span className="admin-report">Reason: {v.reportReason}</span>
                    ) : null}
                    <span className="admin-report">Reports: {v.reportCount ?? 1}</span>
                  </div>
                  <div className="admin-actions">
                    <button
                      className="admin-btn admin-restore"
                      onClick={() => decideVisitReport(v, "restore", "reported")}
                      disabled={pendingIds.has(v.id)}
                    >
                      {pendingIds.has(v.id) ? "Working…" : "Keep visible"}
                    </button>
                    <button
                      className="admin-btn admin-keep"
                      onClick={() => decideVisitReport(v, "hide", "reported")}
                      disabled={pendingIds.has(v.id)}
                    >
                      {pendingIds.has(v.id) ? "Working…" : "Hide"}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}

          {/* ── Hidden visit reports: a hide stays reversible from here ─────── */}
          <h2 className="admin-section">Hidden visit reports</h2>
          <p className="admin-sub">
            Visit accounts a moderator has hidden. Hiding never deletes one, so any
            of these can go back on the pub&apos;s page.
          </p>
          {hiddenVisitReports.length === 0 ? (
            <EmptyQueue state={queueStates.hiddenVisits} subject="hidden visit reports" busy={loading} onRetry={() => void load()}>
              <strong>No hidden visit reports</strong>
              <span>Accounts you hide from the queue above appear here.</span>
            </EmptyQueue>
          ) : (
            <div className="admin-list">
              {hiddenVisitReports.map((v) => (
                <article className="admin-card" key={v.id}>
                  <div className="admin-card-head">
                    <span className="admin-handle">{v.handle}</span>
                    <span className="admin-report">{v.visitedAt}</span>
                  </div>
                  <div className="admin-venue">
                    <span className="admin-venue-name">{venueNames.get(v.venueId) ?? v.venueId}</span>
                    <Link<string> className="admin-venue-link" href={venueMapUrl(v.venueId)}>
                      View on map
                    </Link>
                  </div>
                  {v.note ? <p className="admin-note">{v.note}</p> : null}
                  <div className="admin-meta">
                    {v.busyness ? <span>Busyness: {v.busyness}</span> : null}
                    {v.noise ? <span>Noise: {v.noise}</span> : null}
                    {v.seating ? <span>Seating: {v.seating}</span> : null}
                    {v.serviceWait ? <span>Bar wait: {v.serviceWait}</span> : null}
                    {v.moderatedAt ? (
                      <span>Hidden: {new Date(v.moderatedAt).toLocaleString()}</span>
                    ) : null}
                    {v.moderatorNote ? (
                      <span className="admin-report">Note: {v.moderatorNote}</span>
                    ) : null}
                  </div>
                  <div className="admin-actions">
                    <button
                      className="admin-btn admin-restore"
                      onClick={() => decideVisitReport(v, "restore", "hidden")}
                      disabled={pendingIds.has(v.id)}
                    >
                      {pendingIds.has(v.id) ? "Working…" : "Restore"}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}

          {/* ── Reports, flagged DMs and suspensions (0224) ───────────────── */}
          <SocialSafetyModeration />

          {/* Reported Social stories */}
          <SocialVideoModeration />

          {/* ── Pub photo wall queues ─────────────────────────────────────── */}
          <VenuePhotoModeration
            states={{ reported: queueStates.reportedPhotos, hidden: queueStates.hiddenPhotos }}
            busy={loading}
            onRetry={() => void load()}
            reported={reportedPhotos}
            hidden={hiddenPhotos}
            venueNames={venueNames}
            pendingIds={pendingIds}
            onDecide={decideVenuePhoto}
          />

          {/* ── Profile picture report queue (Social Launch WP4) ─────────────── */}
          <h2 className="admin-section">Reported profile pictures</h2>
          <p className="admin-sub">
            Check reported profile pictures. Keep the good visible, hide the rest.
            A report never hides a face on its own.
          </p>
          {reportedAvatars.length === 0 ? (
            <EmptyQueue state={queueStates.reportedAvatars} subject="reported profile pictures" busy={loading} onRetry={() => void load()}>
              <strong>No reported profile pictures</strong>
              <span>Faces appear here after a reader reports one.</span>
            </EmptyQueue>
          ) : (
            <div className="admin-list">
              {reportedAvatars.map((a) => (
                <article className="admin-card" key={a.profileId}>
                  <div className="admin-card-head">
                    <span className="admin-handle">{a.handle}</span>
                    {a.reportedAt ? (
                      <span className="admin-report">
                        Reported: {new Date(a.reportedAt).toLocaleString()}
                      </span>
                    ) : null}
                  </div>
                  {a.previewUrl ? (
                    <div className="admin-photos">
                      <Image
                        className="admin-photo"
                        src={a.previewUrl}
                        alt={`Profile picture for ${a.handle}`}
                        width={96}
                        height={96}
                        unoptimized
                      />
                    </div>
                  ) : null}
                  <div className="admin-meta">
                    {a.reportReason ? (
                      <span className="admin-report">Reason: {a.reportReason}</span>
                    ) : null}
                    <span className="admin-report">Reports: {a.reportCount || 1}</span>
                  </div>
                  <div className="admin-actions">
                    <button
                      className="admin-btn admin-restore"
                      onClick={() => decideProfileAvatar(a, "restore", "reported")}
                      disabled={pendingIds.has(a.profileId)}
                    >
                      {pendingIds.has(a.profileId) ? "Working…" : "Keep visible"}
                    </button>
                    <label>Illegal content category
                      <select value={illegalCategories[a.profileId] ?? ""} onChange={(event) => setIllegalCategories((current) => ({ ...current, [a.profileId]: event.target.value }))}>
                        <option value="">Choose a category</option>
                        <option value="child_abuse_imagery">Child abuse imagery</option>
                        <option value="terrorism">Terrorism</option>
                      </select>
                    </label>
                    <button
                      className="admin-btn admin-keep"
                      onClick={() => decideProfileAvatar(a, "hide", "reported")}
                      disabled={pendingIds.has(a.profileId) || !illegalCategories[a.profileId]}
                    >
                      {pendingIds.has(a.profileId) ? "Working…" : "Hide"}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}

          <h2 className="admin-section">Hidden profile pictures</h2>
          <p className="admin-sub">
            Profile pictures a moderator has hidden. Hiding never deletes one, so
            any of these can go back on the profile.
          </p>
          {hiddenAvatars.length === 0 ? (
            <EmptyQueue state={queueStates.hiddenAvatars} subject="hidden profile pictures" busy={loading} onRetry={() => void load()}>
              <strong>No hidden profile pictures</strong>
              <span>Faces you hide from the queue above appear here.</span>
            </EmptyQueue>
          ) : (
            <div className="admin-list">
              {hiddenAvatars.map((a) => (
                <article className="admin-card" key={a.profileId}>
                  <div className="admin-card-head">
                    <span className="admin-handle">{a.handle}</span>
                    {a.moderatedAt ? (
                      <span className="admin-report">
                        Hidden: {new Date(a.moderatedAt).toLocaleString()}
                      </span>
                    ) : null}
                  </div>
                  <div className="admin-meta">
                    {a.reportReason ? (
                      <span className="admin-report">Reason: {a.reportReason}</span>
                    ) : null}
                    <span className="admin-report">Reports: {a.reportCount || 0}</span>
                    {a.moderatorNote ? (
                      <span className="admin-report">Note: {a.moderatorNote}</span>
                    ) : null}
                  </div>
                  <div className="admin-actions">
                    <button
                      className="admin-btn admin-restore"
                      onClick={() => decideProfileAvatar(a, "restore", "hidden")}
                      disabled={pendingIds.has(a.profileId)}
                    >
                      {pendingIds.has(a.profileId) ? "Working…" : "Restore"}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}

          <h2 className="admin-section">Reported cover photos</h2>
          <p className="admin-sub">
            Check reported photos in a profile rotation. Keep the good visible, hide the rest.
          </p>
          {reportedCovers.length === 0 ? (
            <EmptyQueue state={queueStates.reportedCovers} subject="reported cover photos" busy={loading} onRetry={() => void load()}>
              <strong>No reported cover photos</strong>
              <span>Rotation photos appear here after a reader reports one.</span>
            </EmptyQueue>
          ) : (
            <div className="admin-list">
              {reportedCovers.map((cover) => (
                <article className="admin-card" key={cover.id}>
                  <div className="admin-card-head">
                    <span className="admin-handle">{cover.handle}</span>
                    <span className="admin-report">Cover {cover.position}</span>
                  </div>
                  {cover.previewUrl ? (
                    <div className="admin-photos">
                      <Image
                        className="admin-photo"
                        src={cover.previewUrl}
                        alt={`Cover photo ${cover.position} for ${cover.handle}`}
                        width={160}
                        height={96}
                        unoptimized
                      />
                    </div>
                  ) : null}
                  <div className="admin-meta">
                    {cover.reportReason ? (
                      <span className="admin-report">Reason: {cover.reportReason}</span>
                    ) : null}
                    <span className="admin-report">Reports: {cover.reportCount || 1}</span>
                    {cover.reportedAt ? (
                      <span>Reported: {new Date(cover.reportedAt).toLocaleString()}</span>
                    ) : null}
                  </div>
                  <div className="admin-actions">
                    <button
                      className="admin-btn admin-restore"
                      onClick={() => decideProfileCover(cover, "restore", "reported")}
                      disabled={pendingIds.has(cover.id)}
                    >
                      {pendingIds.has(cover.id) ? "Working…" : "Keep visible"}
                    </button>
                    <label>Illegal content category
                      <select value={illegalCategories[cover.id] ?? ""} onChange={(event) => setIllegalCategories((current) => ({ ...current, [cover.id]: event.target.value }))}>
                        <option value="">Choose a category</option>
                        <option value="child_abuse_imagery">Child abuse imagery</option>
                        <option value="terrorism">Terrorism</option>
                      </select>
                    </label>
                    <button
                      className="admin-btn admin-keep"
                      onClick={() => decideProfileCover(cover, "hide", "reported")}
                      disabled={pendingIds.has(cover.id) || !illegalCategories[cover.id]}
                    >
                      {pendingIds.has(cover.id) ? "Working…" : "Hide"}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}

          <h2 className="admin-section">Hidden cover photos</h2>
          <p className="admin-sub">
            Cover photos a moderator has hidden. Hiding never deletes one, so it can be restored.
          </p>
          {hiddenCovers.length === 0 ? (
            <EmptyQueue state={queueStates.hiddenCovers} subject="hidden cover photos" busy={loading} onRetry={() => void load()}>
              <strong>No hidden cover photos</strong>
              <span>Hidden rotation photos appear here after moderation.</span>
            </EmptyQueue>
          ) : (
            <div className="admin-list">
              {hiddenCovers.map((cover) => (
                <article className="admin-card" key={cover.id}>
                  <div className="admin-card-head">
                    <span className="admin-handle">{cover.handle}</span>
                    <span className="admin-report">Cover {cover.position}</span>
                  </div>
                  <div className="admin-meta">
                    {cover.reportReason ? (
                      <span className="admin-report">Reason: {cover.reportReason}</span>
                    ) : null}
                    <span className="admin-report">Reports: {cover.reportCount || 0}</span>
                    {cover.moderatedAt ? (
                      <span>Hidden: {new Date(cover.moderatedAt).toLocaleString()}</span>
                    ) : null}
                    {cover.moderatorNote ? (
                      <span className="admin-report">Note: {cover.moderatorNote}</span>
                    ) : null}
                  </div>
                  <div className="admin-actions">
                    <button
                      className="admin-btn admin-restore"
                      onClick={() => decideProfileCover(cover, "restore", "hidden")}
                      disabled={pendingIds.has(cover.id)}
                    >
                      {pendingIds.has(cover.id) ? "Working…" : "Restore"}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </>
      ) : tab === "pubs" ? (
        <VenueSubmissionModeration request={adminRequest} />
      ) : tab === "corrections" ? (
        <VenueCorrectionModeration request={adminRequest} />
      ) : tab === "bills" ? (
        <BillCheckModeration request={adminRequest} />
      ) : (
        <>
          <h2 className="admin-section" style={{ marginTop: 0, borderTop: "none", paddingTop: 0 }}>
            Operator rail
          </h2>
          <p className="admin-sub">
            Check claims from people who run each pub, then review their proposed updates. Accepting a
            proposal records who sent it. It never overwrites existing notes.
          </p>

          {operatorMsg ? (
            <div className="admin-msg" role={operatorMsg.tone}>
              {operatorMsg.text}
            </div>
          ) : null}

          <div className="admin-bar">
            <button
              type="button"
              className="admin-btn"
              onClick={() => void loadOperators()}
              disabled={operatorLoading}
            >
              {operatorLoading ? "Loading…" : "Refresh"}
            </button>
          </div>

          <h3 className="admin-section">Pending operator claims</h3>
          {operatorClaims.length === 0 ? (
            <EmptyQueue state={queueStates.operatorClaims} subject="pending claims" busy={operatorLoading} onRetry={() => void loadOperators()}>
              <strong>No pending claims</strong>
              <span>Confirm a claim outside PUBMAXX. Check the email domain, ring the bar or read the document.</span>
            </EmptyQueue>
          ) : (
            <div className="admin-list">
              {operatorClaims.map((c) => (
                <article className="admin-card" key={c.id}>
                  <div className="admin-card-head">
                    <span className="admin-handle">{c.venueName ?? venueNames.get(c.venueId) ?? c.venueId}</span>
                    <span className="admin-report">{c.evidenceKind}</span>
                  </div>
                  <p className="admin-note">{c.evidenceNote}</p>
                  <div className="admin-meta">
                    <Link className="admin-venue-link" href={`/pubs/${encodeURIComponent(c.venueId)}#ledger`}>
                      Open the ledger
                    </Link>
                    <span>Filed: {new Date(c.createdAt).toLocaleString()}</span>
                  </div>
                  <div className="admin-actions">
                    <button
                      className="admin-btn admin-restore"
                      onClick={() => void decideOperatorClaim(c.id, "verify")}
                      disabled={operatorActionIds.has(c.id)}
                    >
                      {operatorActionIds.has(c.id) ? "Working…" : "Approve"}
                    </button>
                    <button
                      className="admin-btn admin-keep"
                      onClick={() => void decideOperatorClaim(c.id, "reject")}
                      disabled={operatorActionIds.has(c.id)}
                    >
                      {operatorActionIds.has(c.id) ? "Working…" : "Reject"}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}

          <h3 className="admin-section">Pending proposals</h3>
          {operatorProposals.length === 0 ? (
            <EmptyQueue state={queueStates.operatorProposals} subject="pending proposals" busy={operatorLoading} onRetry={() => void loadOperators()}>
              <strong>No pending proposals</strong>
              <span>Proposals from approved pub operators land here for review before they show.</span>
            </EmptyQueue>
          ) : (
            <div className="admin-list">
              {operatorProposals.map((p) => (
                <article className="admin-card" key={p.id}>
                  <div className="admin-card-head">
                    <span className="admin-handle">{venueNames.get(p.venueId) ?? p.venueId}</span>
                    <span className="admin-report">{p.type}</span>
                  </div>
                  <p className="admin-note">
                    {p.payload.field ? <strong>{p.payload.field}: </strong> : null}
                    {p.payload.title ? <strong>{p.payload.title} </strong> : null}
                    {p.payload.startsAt ? <em>({p.payload.startsAt}) </em> : null}
                    {p.payload.body ?? ""}
                  </p>
                  <div className="admin-meta">
                    <Link className="admin-venue-link" href={`/pubs/${encodeURIComponent(p.venueId)}#ledger`}>
                      Open the ledger
                    </Link>
                    <span>Proposed: {new Date(p.createdAt).toLocaleString()}</span>
                  </div>
                  <div className="admin-actions">
                    <button
                      className="admin-btn admin-restore"
                      onClick={() => void decideOperatorProposal(p.id, "accept")}
                      disabled={operatorActionIds.has(p.id)}
                    >
                      {operatorActionIds.has(p.id) ? "Working…" : "Accept"}
                    </button>
                    <button
                      className="admin-btn admin-keep"
                      onClick={() => void decideOperatorProposal(p.id, "decline")}
                      disabled={operatorActionIds.has(p.id)}
                    >
                      {operatorActionIds.has(p.id) ? "Working…" : "Decline"}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </>
      )}
    </main>
  );
}
