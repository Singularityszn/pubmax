"use client";

import type { Route } from "next";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from "react";

import { useAuth } from "@/components/auth/authContext";
import { readProviderAccountRevision, readProviderAccountSignal, subscribeProviderIdentityRevision } from "@/lib/authProviderRevision";
import { barTabPath, profilePath } from "@/lib/appLink";
import { readActiveRoundCode } from "@/lib/activeRound";
import { getAnonId } from "@/lib/anonId";
import { authedActionFetch } from "@/lib/authedFetch";
import { guestKeepsOpenForm } from "@/lib/deviceAccountIdentity";
import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import { trackEvent } from "@/lib/analytics";
import type { CityId } from "@/lib/cities";
import { unresolvedVenueLabel } from "@/lib/cityVenueIds";
import { currencyForVenueId, type PriceCurrency } from "@/lib/formatGbp";
import type { PintDropDTO } from "@/lib/feed";
import {
  buildOptimisticSpillDrop, buildOptimisticSpillRetryPayload, createOptimisticSpillPhotoPreview,
  emitOptimisticSpillChange, failOptimisticSpill, newOptimisticSpillClientId,
  readOptimisticSpills, reconcileOptimisticSpill, revokeOptimisticSpillPhotoPreview,
  shouldOptimisticallyAppearInFeed, upsertOptimisticSpill, writeOptimisticSpills,
} from "@/lib/optimisticSpillPost";
import { pintDropFailureFallback, PINT_DROP_UNCONFIRMED, startPintDropSubmission, transitionPintDropSubmission } from "@/lib/pintDropSubmission";
import { lastTrainComposeFields } from "@/lib/lastTrainBadge";
import { filterMapPintDropEntries, type MapPintDropVenue } from "@/lib/mapPintDropPolicy";
import {
  confirmationOutcomeLine,
  parseConfirmationOutcome,
  type PintDropConfirmationOutcome,
} from "@/lib/pintDropSecondDrinker";
import type { ConfirmedPriceInput } from "@/lib/priceTier";
import { priceFallFor, type PriceFall } from "@/lib/priceFall";
import {
  cityDropsWithVenueReads,
  venueDropsAfterRead,
  venueDropsAfterRecheck,
  withoutReportedDrops,
  type VenueDropRead,
  type VenueDropReadStatus,
} from "@/lib/venueDropRead";
import { clearPintDropDraft, pintDropDraftToHold, restorePintDropDraft, takeBackPintDropDraft, writeLastLoggedDrink } from "@/lib/pintDropDraft";
import { heldPricePosted } from "@/components/map/heldPricePost";
import { appendPintDropStopToActiveRound } from "@/components/map/pintDropRoundStop";
import { usePintDropResend } from "@/components/map/usePintDropResend";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";
import { pintDropAuthorValue } from "@/lib/pintDropComposerIdentity";
import { notifyCheapPintPingQualified } from "@/lib/cheapPintPingQualifyClient";
import type { PintDrop, VibeTag } from "@/lib/pintDropShared";
import {
  captureRoundAppendSnapshot,
  captureRoundRequestIdentity,
} from "@/lib/roundRequest";
import { DEFAULT_DRINK_MEASURE, type DrinkMeasure } from "@/lib/drinkMeasure";
import { proposeWithTagsForDrop, withTagHandlesFor } from "@/components/map/composer/proposeWithTags";
import {
  appendWithSuffix,
  DEFAULT_VISIBILITY,
  spillHasSubmissionEvidence,
  type Visibility,
} from "@/lib/spill";
import type { LastPintDecision } from "@/lib/tfl";
import { venueMapUrl } from "@/lib/venueMapUrl";
import type { PintPriceSplit } from "@/lib/pintDropAgreement";
import {
  BILL_READING_RECEIPT_LINE,
  PUB_PRICE_NOT_SAVED_LINE,
  UNCHECKED_RECEIPT_LINE,
  hasPositivePrice,
  isPricedWrite,
  isUncheckedPrice,
  readAwardedPricePoints,
  chosenPhotoRefusal,
  priceEvidenceFor,
} from "@/lib/pintDropReceipt";
import { attachPhotos, photoFitMessage } from "@/lib/attachPhotos";
import { receiptShareFromSavedDrop, type ReceiptShare } from "@/lib/pintReceipt";
import { pintTrustFor, pintTrustSignalFields, type PintTrustState } from "@/lib/pintTrust";
import { isPintDropRating, PINT_DROP_STARS_NOT_SAVED } from "@/lib/pintDropRating";
import type { RatingValue } from "@/lib/ratings";

const PRICE_FALL_CLOCK_MS = 60_000;
const PINT_DROP_ALREADY_POSTED = "Your first try did post this Pint Drop. Nothing was sent twice.";

/** What a saved drop could not save beside itself, in the drinker's words. The same send completes it. */
function unsavedPartLine(
  rating: RatingValue | null,
  data: { ratingSaved?: unknown; communityPriceSaved?: unknown; drop?: { rating?: unknown } | null },
): string | null {
  if (rating !== null && (data.ratingSaved === false || data.drop?.rating !== rating)) return PINT_DROP_STARS_NOT_SAVED;
  return data.communityPriceSaved === false ? PUB_PRICE_NOT_SAVED_LINE : null;
}

function trackPintDropPriceOnce(priceGbp: unknown, alreadyTracked: boolean): boolean {
  if (alreadyTracked || typeof priceGbp !== "number" || !hasPositivePrice(priceGbp)) return alreadyTracked;
  trackEvent("pint_drop_price_submitted");
  return true;
}

// The API DTO carries photo URLs on every drop; lib/pintDrops owns the base
// shape, so we augment it here at the client boundary rather than editing lib/*.
export type DropWithPhotos = PintDrop & {
  pintPhotoUrl: string | null;
  venuePhotoUrl: string | null;
  /** The bill behind this price, or null (captain 7 Sept 2026). Absent on every
   *  drop written before migration 0153, and on every drop with no price. */
  receiptPhotoUrl?: string | null;
  verifiedContributor?: true;
  optimistic?: PintDropDTO["optimistic"];
};

/** Re-exported from its owner so a surface can take it from either door. */
export type { VenueDropReadStatus } from "@/lib/venueDropRead";

export type PhotoSlot = { file: File; previewUrl: string };
/**
 * Keep the pint, venue and bill photos separate because the drop displays
 * them separately. lib/pintDropReceipt.ts owns the attachment requirements.
 */
export type PhotoSlotName = "pint" | "venue" | "receipt";

/** Success/error banner after a drop — optional next-action links for Loop 2. */
export type DropMsg = {
  ok: boolean;
  text: string;
  saved?: { requestId: string; publicVenueId?: string };
  pointsEarned?: number;
  links?: Array<{ href: Route; label: string }>;
  /** A priced drop landed, so the duty census card may follow the receipt. */
  census?: boolean;
  /** The receipt a saved public drop offers to share (lib/pintReceipt.ts). */
  receipt?: ReceiptShare | null;
  accountRevision?: number;
  retry?: { venueId: string; send: () => Promise<void>; /** The open composer still holds this post. */ ownsForm: boolean };
};

const VENUE_DROP_READ_TIMEOUT_MS = 8_000;
const MAX_VIBE_TAGS = 4; // mirrors the server cap in lib/pintDrops.ts.

/**
 * The measure fields a write carries, from the composer's own form.
 *
 * Module scope on purpose. The submit path is already at ESLint's complexity
 * ceiling, and the label rule (only an `other` measure carries one) is one
 * decision that three call sites need: the optimistic row, the request body
 * and the receipt. Deciding it once here keeps all three in step and leaves
 * the branch out of the handler.
 */
function measureFieldsOf(form: {
  measure: DrinkMeasure;
  measureLabel: string;
}): { measure: DrinkMeasure; measureLabel: string } {
  return {
    measure: form.measure,
    measureLabel: form.measure === "other" ? form.measureLabel.trim() : "",
  };
}

function fileOfPhoto(photo: PhotoSlot | null): File | null {
  return photo?.file ?? null;
}

function previewUrlOfPhoto(photo: PhotoSlot | null): string | null {
  return photo?.previewUrl ?? null;
}

function groupDropsByVenueId(drops: DropWithPhotos[]): Map<string, DropWithPhotos[]> {
  const grouped = new Map<string, DropWithPhotos[]>();
  for (const drop of drops) {
    grouped.set(drop.venueId, [...(grouped.get(drop.venueId) ?? []), drop]);
  }
  return grouped;
}

// Owns all client-side /api/pint-drops interaction: fetch, per-venue refresh,
// submit (multipart), report, composer form + photo slot state. API contract unchanged.
// `cityId` scopes the unscoped map-layer fetch so Manchester demo seeds colour
// Manchester pins without leaking into the London feed.
/**
 * Refresh the other report once the second-reporter pass confirms a price.
 */
function rereadLaneOnMint(
  outcome: PintDropConfirmationOutcome | null,
  reread: () => void,
): void {
  if (outcome?.status === "confirmed") reread();
}

/**
 * What stands behind a landed price while the pin waits, as the composer's
 * receipt words it. `bill`: the drinker sent the bill and the server is
 * reading it (the answer's `billCheck: "reading"`, captain 5 Nov 2026).
 * `unchecked`: the server returned unchecked evidence without a scheduled bill read.
 */
export type DropReceiptWait = "bill" | "unchecked" | null;

export function dropReceiptWait(data: { drop?: unknown; billCheck?: unknown }): DropReceiptWait {
  if (data.billCheck === "reading") return "bill";
  return isUncheckedPrice(data.drop as Parameters<typeof isUncheckedPrice>[0]) ? "unchecked" : null;
}

export function dropReceiptText(
  addedToNight: boolean,
  outcome: PintDropConfirmationOutcome | null,
  submittedPrice: string,
  wait: DropReceiptWait = null,
  currency: PriceCurrency = "GBP",
): string {
  const receipt = addedToNight
    ? "Cheers. Added to your night."
    : "Cheers. Your Pint Drop is live.";
  const submittedGbp = Number(submittedPrice);
  const outcomeLine = confirmationOutcomeLine(
    outcome,
    Number.isFinite(submittedGbp) ? submittedGbp : null,
    currency,
  );
  // The pass's own sentence wins (a mint over two typed prices says so). With
  // nothing stronger to say, the drinker is told once why the pin is quiet:
  // a bill is being read, or a typed price waits for a second drinker.
  const waitLine =
    wait === "bill" ? BILL_READING_RECEIPT_LINE : wait === "unchecked" ? UNCHECKED_RECEIPT_LINE : null;
  const line = outcomeLine ?? waitLine;
  return line ? `${receipt} ${line}` : receipt;
}

export function usePintDrops(
  cityId: CityId = "london",
  mapVenues?: readonly MapPintDropVenue[],
  /**
   * #1462 — the figure the log intent arrived carrying, or null. It is a SEED
   * for the price field and nothing more: `useVenueDraft` is the ONE owner of
   * what a venue's composer holds, so the seed is handed to that hydration
   * rather than written over it. A saved draft outranks it, because a draft is
   * the drinker's own unfinished work and the seed is only a door's opening
   * offer.
   */
  priceSeed: string | null = null,
  onPubPriceSaved: (venueId: string) => void = () => undefined,
) {
  const {
    user,
    session,
    loading: authLoading,
    configured: authConfigured,
    handle: accountHandle,
    identityResolved,
    getCurrentUserId,
  } = useAuth();
  const signedIn = Boolean(user && session);
  const identityReady = !authLoading && identityResolved;
  const roundIdentity = useMemo(
    () =>
      authLoading
        ? null
        : captureRoundRequestIdentity(user?.id ?? null, session),
    [authLoading, session, user?.id],
  );
  const [handle, setHandle] = useState(() =>
    safeLocalStorage()?.getItem("pubmax_handle") ?? "",
  );
  // lib/venueDropRead.ts owns the read statuses. The price-read contract in
  // docs/rules/lib-prices-trust-and-drinks.md governs absence wording and fallbacks.
  const [venueDropStatus, setVenueDropStatus] = useState<
    Map<string, VenueDropReadStatus>
  >(() => new Map());
  const venueDropRequests = useRef(new Map<string, symbol>());
  const venueDropReads = useRef(new Map<string, readonly DropWithPhotos[]>());
  const openVenueReads = useRef(new Set<string>());
  const [dropsByVenueId, setDropsByVenueId] = useState<Map<string, DropWithPhotos[]>>(
    () => new Map(),
  );
  const [composerOpen, setComposerOpenState] = useState(false);
  const [dealComposerOpen, setDealComposerOpen] = useState(false);
  const setComposerOpen = useCallback((open: boolean) => {
    setDealComposerOpen(false);
    setComposerOpenState(open);
  }, []);
  // The second drinker's door (lib/pintDropSecondDrinker.ts). "Still £4.50?"
  // on the venue sheet seeds the composer with the figure the pub's lane
  // already prints, through the SAME hydration the log intent's `price=`
  // rides, so a saved draft still outranks it and nothing here submits. The
  // URL seed wins when both are present, because a door the reader arrived
  // through is the older promise.
  const [confirmSeed, setConfirmSeed] = useState<string | null>(null);
  const seedComposerPrice = useCallback((price: string | null) => {
    setConfirmSeed(price);
  }, []);
  const [dropForm, setDropForm] = useState({
    price: "",
    drink: "",
    // The SERVING the price is about (battle test D04). Defaults to the
    // measure the pint lane already assumed, so the composer opens on the
    // ordinary case and a half is one tap away rather than a free-text hope.
    measure: DEFAULT_DRINK_MEASURE as DrinkMeasure,
    measureLabel: "",
    note: "",
    era: "",
    withWho: "",
  });
  // Visibility (issue #29 backbone; this composer is the first writer of it).
  // Additive field — defaults to `public`, matching the server default exactly.
  const [visibility, setVisibility] = useState<Visibility>(DEFAULT_VISIBILITY);
  // Selected vibe tags (client-side UX only — the server re-filters against its
  // own allowlist). Multi-select, capped at MAX_VIBE_TAGS by toggleVibeTag.
  const [vibeTags, setVibeTags] = useState<VibeTag[]>([]);
  const [rating, setRating] = useState<RatingValue | null>(null);
  const [pintPhoto, setPintPhoto] = useState<PhotoSlot | null>(null);
  const [venuePhoto, setVenuePhoto] = useState<PhotoSlot | null>(null);
  const [receiptPhoto, setReceiptPhoto] = useState<PhotoSlot | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const { find: resendOf, remember, forget, leaveForm, holds } = usePintDropResend({
    content: { form: dropForm, visibility, vibeTags, rating }, photos: [pintPhoto, venuePhoto, receiptPhoto],
  });
  const [dropMsg, setDropMsgState] = useState<DropMsg | null>(null);
  // Every message belongs to the account it was written for. One written
  // without an explicit account takes the current one, so a later account
  // never reads another's receipt, recovery or report notice.
  const setDropMsg = useCallback((next: DropMsg | null | ((current: DropMsg | null) => DropMsg | null)) => {
    setDropMsgState((current) => {
      const value = typeof next === "function" ? next(current) : next;
      return value && value.accountRevision === undefined
        ? { ...value, accountRevision: readProviderAccountRevision() }
        : value;
    });
  }, []);
  const accountRevision = useSyncExternalStore(
    subscribeProviderIdentityRevision,
    readProviderAccountRevision,
    readProviderAccountRevision,
  );
  const pintInputRef = useRef<HTMLInputElement>(null);
  const venueInputRef = useRef<HTMLInputElement>(null);
  // EVERY PREVIEW URL THIS HOOK HAS MINTED AND NOT YET REVOKED. A slot's URL
  // is revoked when the slot is replaced or removed; a URL handed to an
  // optimistic row (map drop, feed spill) outlives the composer and is revoked
  // when the server row replaces it. Stored retries retain their URLs across
  // unmount. One set, so nothing is revoked twice and nothing still on screen is
  // revoked by a sibling slot changing.
  const livePreviewUrls = useRef(new Set<string>());
  // Ref guard + reportedDropIds is the whole "pending state" for reports —
  // the button unmounts on click, so double-submit can't happen.
  const reportsInFlight = useRef(new Set<string>());
  const [reportedDropIds, setReportedDropIds] = useState<ReadonlySet<string>>(() => new Set());
  // Abort in-flight city-scoped list fetches when city changes or a newer
  // refresh supersedes an older one (avoids stale London drops painting Manchester).
  const cityListAbortRef = useRef<AbortController | null>(null);
  const [cityDropRead, setCityDropRead] = useState<{ cityId: CityId; status: "ready" | "unavailable" | "retrying" } | null>(null);
  const cityDropStatus = cityDropRead?.cityId === cityId ? cityDropRead.status : "loading";

  const readCityDrops = useCallback(function read(initial = false) {
    cityListAbortRef.current?.abort();
    const ac = new AbortController();
    cityListAbortRef.current = ac;
    const qs = new URLSearchParams({ city: cityId });
    const deadline = setTimeout(() => ac.abort(), VENUE_DROP_READ_TIMEOUT_MS);
    fetch(`/api/pint-drops?${qs.toString()}`, {
      signal: ac.signal, cache: "no-store",
    })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error("bad status"))))
      .then((data: { drops?: DropWithPhotos[] }) => {
        if (!ac.signal.aborted) {
          setDropsByVenueId(cityDropsWithVenueReads(groupDropsByVenueId(data.drops ?? []), venueDropReads.current));
          setCityDropRead({ cityId, status: "ready" });
        }
      })
      .catch(() => {
        if (cityListAbortRef.current !== ac) return;
        if (initial) setDropsByVenueId(cityDropsWithVenueReads(new Map(), venueDropReads.current));
        // One failed read is common on a phone network, so the first failure asks again before it warns.
        if (initial) read();
        else setCityDropRead({ cityId, status: "unavailable" });
      }).finally(() => clearTimeout(deadline));
  }, [cityId]);

  useEffect(() => {
    readCityDrops(true);
    return () => {
      cityListAbortRef.current?.abort();
      cityListAbortRef.current = null;
    };
  }, [readCityDrops]);

  // The per-venue read contract, including cancellation, lives in
  // docs/rules/lib-prices-trust-and-drinks.md#london-zone-estimates.
  // A quiet read re-checks a pub whose rows are already on screen. It never
  // puts the sheet back to pending, and a read it could not run changes nothing.
  const readVenueDrops = useCallback((venueId: string, quiet: boolean) => {
    const request = Symbol();
    const controller = new AbortController();
    venueDropRequests.current.set(venueId, request);
    if (!quiet) {
      setVenueDropStatus((current) => {
        const next = new Map(current);
        next.set(venueId, "idle");
        return next;
      });
    }
    // ONE RULE for both outcomes (lib/venueDropRead.ts), so the failure path
    // cannot quietly grow a second answer.
    const settle = (read: VenueDropRead<DropWithPhotos>) => {
      clearTimeout(deadline);
      if (venueDropRequests.current.get(venueId) !== request) return;
      venueDropRequests.current.delete(venueId);
      if (quiet && read.status !== "ready") return;
      const lastRead = venueDropReads.current.get(venueId);
      if (read.status === "ready") venueDropReads.current.set(venueId, read.drops);
      setDropsByVenueId((current) => {
        const held = current.get(venueId);
        const kept = quiet && read.status === "ready"
          ? venueDropsAfterRecheck(held, lastRead, read.drops)
          : venueDropsAfterRead(held, read);
        if (kept === held) return current;
        const next = new Map(current);
        next.set(venueId, kept as DropWithPhotos[]);
        return next;
      });
      setVenueDropStatus((current) => {
        const next = new Map(current);
        next.set(venueId, read.status);
        return next;
      });
    };
    const deadline = setTimeout(() => {
      settle({ status: "unavailable" });
      controller.abort();
    }, VENUE_DROP_READ_TIMEOUT_MS);
    fetch(`/api/pint-drops?venueId=${encodeURIComponent(venueId)}`, { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error("bad status"))))
      .then((data: { drops?: DropWithPhotos[] }) => {
        settle({ status: "ready", drops: data.drops ?? [] });
      })
      .catch(() => settle({ status: "unavailable" }));
    return () => {
      settle({ status: "unavailable" });
      controller.abort();
    };
  }, []);

  const refreshVenueDrops = useCallback((venueId: string) => {
    openVenueReads.current.add(venueId);
    const cancel = readVenueDrops(venueId, false);
    return () => {
      openVenueReads.current.delete(venueId);
      cancel();
    };
  }, [readVenueDrops]);

  const retryCityDrops = useCallback(() => {
    setCityDropRead({ cityId, status: "retrying" });
    readCityDrops();
  }, [cityId, readCityDrops]);
  // Refresh the WHOLE drops layer from the public list (city-scoped). This is
  // the same read the initial load uses — so #29 visibility filtering re-applies —
  // and re-groups by venue, which repaints every pin halo / venue signal. Live
  // updates (issue #37, useLiveDrops) call this on a new-drop signal. Fail-soft:
  // a failed refresh leaves the current layer intact (does NOT wipe it), so a
  // transient hiccup never blanks the map. The city list is capped, so it cannot
  // prove a drop has left. Each open pub is re-read quietly instead, so a drop
  // moderation or a deleted account withdrew leaves its sheet on this refresh.
  const refreshAllDrops = useCallback(() => {
    readCityDrops();
    for (const venueId of openVenueReads.current) {
      if (!venueDropRequests.current.has(venueId)) readVenueDrops(venueId, true);
    }
  }, [readCityDrops, readVenueDrops]);

  // Pick a photo for one slot: pre-validate (type + size) before we ever build a
  // preview or submit, so bad files are caught client-side.
  // ONE TABLE FOR THREE SLOTS. It was a pair of ternaries per function, and a
  // third slot would have made six places to keep in step.
  const photoSlots = {
    pint: { value: pintPhoto, set: setPintPhoto, input: pintInputRef },
    venue: { value: venuePhoto, set: setVenuePhoto, input: venueInputRef },
    receipt: { value: receiptPhoto, set: setReceiptPhoto, input: null },
  } as const;

  function revokePreview(url: string) {
    if (!livePreviewUrls.current.delete(url)) return;
    revokeOptimisticSpillPhotoPreview(url);
  }

  function pickPhoto(slot: PhotoSlotName, file: File | undefined, inputEl: HTMLInputElement | null) {
    const current = photoSlots[slot].value;
    const setSlot = photoSlots[slot].set;
    if (!file) return;
    const refusal = chosenPhotoRefusal(file);
    if (refusal) {
      setDropMsg({ ok: false, text: refusal });
      if (inputEl) inputEl.value = "";
      return;
    }
    if (current) revokePreview(current.previewUrl);
    setDropMsg(null);
    const previewUrl = createOptimisticSpillPhotoPreview(file);
    livePreviewUrls.current.add(previewUrl);
    setSlot({ file, previewUrl });
  }

  // Toggle a vibe tag on/off. Multi-select, but silently ignores a new
  // selection once MAX_VIBE_TAGS is reached (the server caps identically).
  function toggleVibeTag(tag: VibeTag) {
    setVibeTags((current) =>
      current.includes(tag)
        ? current.filter((t) => t !== tag)
        : current.length >= MAX_VIBE_TAGS
          ? current
          : [...current, tag],
    );
  }

  function removePhoto(slot: PhotoSlotName) {
    const current = photoSlots[slot].value;
    const setSlot = photoSlots[slot].set;
    const inputEl = photoSlots[slot].input?.current;
    if (current) revokePreview(current.previewUrl);
    setSlot(null);
    if (inputEl) inputEl.value = "";
  }

  const composerRevision = useRef(0);

  // `keepPreviews` is the post: the slots empty, but their URLs now belong to
  // the optimistic row that is about to render them.
  const resetComposer = useCallback((options?: { keepPreviews?: boolean }) => {
    composerRevision.current += 1;
    leaveForm();
    setSubmitting(false);
    setDropMsg((current) => current?.retry?.ownsForm ? null : current);
    const release = (current: PhotoSlot | null) => {
      if (current && !options?.keepPreviews && livePreviewUrls.current.delete(current.previewUrl)) {
        revokeOptimisticSpillPhotoPreview(current.previewUrl);
      }
      return null;
    };
    setPintPhoto(release);
    setVenuePhoto(release);
    setReceiptPhoto(release);
    setDropForm({
      price: "",
      drink: "",
      measure: DEFAULT_DRINK_MEASURE,
      measureLabel: "",
      note: "",
      era: "",
      withWho: "",
    });
    setVibeTags([]);
    setRating(null);
    setVisibility(DEFAULT_VISIBILITY);
    if (pintInputRef.current) pintInputRef.current.value = "";
    if (venueInputRef.current) venueInputRef.current.value = "";
  }, [setDropMsg, leaveForm]);

  // A different account does not inherit an unsent draft: its text, price and
  // photos belong to the account that typed and picked them. A guest who proved
  // to be the account keeps theirs. Deferred out of the effect body.
  const composerAccount = useRef(accountRevision);
  useEffect(() => {
    if (composerAccount.current === accountRevision) return;
    composerAccount.current = accountRevision;
    if (guestKeepsOpenForm(accountRevision)) return;
    void Promise.resolve().then(() => resetComposer());
  }, [accountRevision, resetComposer]);

  // Revoke composer previews on unmount, but leave stored retries their photos. Empty
  // deps on purpose: a cleanup keyed on the slots ran with the previous
  // closure, so changing ONE slot revoked all three (review finding CMP-2).
  useEffect(() => {
    const held = livePreviewUrls.current;
    return () => {
      const storage = safeLocalStorage();
      const retained = new Set(storage ? readOptimisticSpills(storage).flatMap(({ retry }) =>
        retry ? [retry.pintPhotoUrl, retry.venuePhotoUrl, retry.receiptPhotoUrl] : [],
      ) : []);
      for (const url of held) {
        if (!retained.has(url)) revokeOptimisticSpillPhotoPreview(url);
      }
      held.clear();
    };
  }, []);

  function updateOptimisticFeedStorage(
    update: (current: ReturnType<typeof readOptimisticSpills>) => ReturnType<typeof readOptimisticSpills>,
  ) {
    const storage = safeLocalStorage();
    if (!storage) return;
    const next = update(readOptimisticSpills(storage));
    writeOptimisticSpills(storage, next);
    emitOptimisticSpillChange();
  }

  function submitDrop(
    event: FormEvent,
    venueId: string,
    options?: { venueName?: string; lastTrainDecision?: LastPintDecision | null },
    heldPriceId?: string,
  ) {
    event.preventDefault();
    if (submitting) return;
    if (
      !spillHasSubmissionEvidence({
        price: dropForm.price,
        note: dropForm.note,
        withWho: dropForm.withWho,
      })
    ) {
      setDropMsg({ ok: false, text: "Add a price or a passed-down note." });
      return;
    }
    const resend = resendOf(venueId);
    return resend?.send ? resend.send() : submitDropRequest(venueId, options, resend?.requestId ?? heldPriceId);
  }

  async function submitDropRequest(
    venueId: string,
    options?: { venueName?: string; lastTrainDecision?: LastPintDecision | null },
    clientRequestId = newOptimisticSpillClientId(),
  ) {
    const submittedAccountRevision = readProviderAccountRevision();
    const submittedAccountSignal = readProviderAccountSignal();
    const submittedRound = captureRoundAppendSnapshot(
      roundIdentity,
      accountHandle,
      readActiveRoundCode(),
      safeLocalStorage(),
    );
    const sent = { content: { form: dropForm, visibility, vibeTags, rating }, photos: [pintPhoto, venuePhoto, receiptPhoto] };
    const heldDraft = pintDropDraftToHold(safeSessionStorage(), venueId, sent.content, clientRequestId, sent.photos.some(Boolean));
    setSubmitting(true);
    setDropMsg(null);
    const submittedAuthor = pintDropAuthorValue({
      accountHandle,
      draftHandle: handle,
      signedIn,
      identityReady,
      authRequired: authConfigured,
    });
    if (!submittedAuthor.canSubmit) {
      setSubmitting(false);
      setDropMsg({
        ok: false,
        text:
          authConfigured && !signedIn
            ? "Sign in to post a Pint Drop."
            : "Finish setting your PUBMAXX handle before posting.",
      });
      return;
    }
    const submittedComposerRevision = composerRevision.current;
    const body = new FormData();
    // The form closes below, so a photo that cannot go must say so before that.
    try {
      await attachPhotos(body, { pint_photo: fileOfPhoto(pintPhoto), venue_photo: fileOfPhoto(venuePhoto), receipt_photo: fileOfPhoto(receiptPhoto) });
    } catch (error) {
      if (submittedAccountSignal.aborted || composerRevision.current !== submittedComposerRevision) return;
      setSubmitting(false);
      setDropMsg({ ok: false, text: photoFitMessage(error, "Could not open that photo. Remove it, then choose another one.") });
      return;
    }
    if (submittedAccountSignal.aborted || composerRevision.current !== submittedComposerRevision) return;
    // THE BILL IS OPTIONAL HERE (captain decision 9, 1 Nov 2026). A price sent
    // without one lands `unchecked`: on the pub's own sheet, dated and named,
    // and on the map only once a second drinker agrees. Nothing is refused and
    // nothing nags; the composer's one line says what the bill buys.
    const passedDownNote = appendWithSuffix(dropForm.note, dropForm.withWho);
    // "With" handles become tags once the drop has an id; they are
    // never part of the note (lib/pintDropWithTags.ts). They ride the retry
    // payload too, so a retried save retains the selected tags.
    const submittedWithHandles = withTagHandlesFor(dropForm.withWho, visibility);
    // Wave G1: only stamp leave-by + decision when a LIVE Last Pint verdict is
    // on screen — never attach live_data_unavailable or a missing leave-by.
    const trainFields = lastTrainComposeFields(options?.lastTrainDecision ?? null);
    const optimisticInput = {
      clientRequestId,
      venueId,
      venueName: options?.venueName,
      handle: submittedAuthor.handle,
      priceGbp: dropForm.price,
      drink: dropForm.drink,
      rating: isPintDropRating(rating) ? rating : null,
      passedDownNote,
      era: dropForm.era,
      visibility,
      vibeTags,
      pintPhotoUrl: previewUrlOfPhoto(pintPhoto),
      venuePhotoUrl: previewUrlOfPhoto(venuePhoto),
      // The retry sends the bill and the measure too, never a default pint.
      receiptPhotoUrl: previewUrlOfPhoto(receiptPhoto),
      ...measureFieldsOf(dropForm),
      createdAt: new Date().toISOString(),
      ...(trainFields ?? {}),
      // The retry payload keeps them only when there are some.
      withHandles: submittedWithHandles,
    };
    const optimisticDrop = buildOptimisticSpillDrop(optimisticInput);
    const publishToFeed = shouldOptimisticallyAppearInFeed(visibility);
    if (publishToFeed) {
      updateOptimisticFeedStorage((current) =>
        upsertOptimisticSpill(
          current,
          optimisticDrop,
          buildOptimisticSpillRetryPayload(optimisticInput),
        ),
      );
    }
    const optimisticMapDrop: DropWithPhotos = {
      id: optimisticDrop.id,
      venueId,
      handle: optimisticDrop.handle,
      drink: optimisticDrop.drink,
      // The optimistic row carries its measure too, so a half never
      // flashes through the pint lane between the tap and the answer.
      ...measureFieldsOf(dropForm),
      priceGbp: optimisticDrop.priceGbp,
      // And its evidence, by the same rule the store applies to the answer,
      // so a price never flashes the pin's mark before its bill has been read
      // (lib/pintDropReceipt.ts).
      ...(() => {
        const priceEvidence = priceEvidenceFor(optimisticDrop.priceGbp);
        return priceEvidence ? { priceEvidence } : {};
      })(),
      passedDownNote: optimisticDrop.passedDownNote,
      era: optimisticDrop.era,
      vibeTags: optimisticDrop.vibeTags as VibeTag[],
      provenance: optimisticDrop.provenance,
      status: "visible",
      visibility,
      createdAt: optimisticDrop.createdAt,
      pintPhotoUrl: optimisticDrop.pintPhotoUrl,
      venuePhotoUrl: optimisticDrop.venuePhotoUrl,
      // The bill shows on the row the moment it is posted, from the same local
      // preview the other two use, so the drinker sees their own evidence
      // before the upload lands.
      receiptPhotoUrl: previewUrlOfPhoto(receiptPhoto),
      ...(isPintDropRating(rating) ? { rating } : {}),
      optimistic: optimisticDrop.optimistic,
      ...trainFields,
    };
    setDropsByVenueId((current) => {
      const next = new Map(current);
      next.set(venueId, [optimisticMapDrop, ...(next.get(venueId) ?? []).filter((drop) => drop.id !== optimisticMapDrop.id)]);
      return next;
    });

    // Capture form fields BEFORE resetComposer clears them.
    const submittedHandle = submittedAuthor.handle.trim();
    const submittedDrink = dropForm.drink;
    const submittedPrice = dropForm.price;
    const submittedMeasure = measureFieldsOf(dropForm);
    const submittedEra = dropForm.era;
    const submittedVisibility = visibility;
    const submittedVibeTags = [...vibeTags];
    const submittedRating = rating;
    // A rated post keeps its form open until it saves. Once that form closes, it is a post like any other.
    const inForm = submittedRating !== null;
    const holdsForm = () => inForm && composerRevision.current === submittedComposerRevision;
    if (inForm) restorePintDropDraft(safeSessionStorage(), venueId, heldDraft);
    else clearPintDropDraft(safeSessionStorage(), venueId);
    const local = safeLocalStorage();
    if (local) {
      try {
        local.setItem("pubmax_handle", submittedHandle);
      } catch {
        // Storage blocked — handle can be re-entered later.
      }
    }
    // The previews stay alive for the optimistic row (review finding NEW-1).
    const handedOffPreviews = sent.photos.flatMap((slot) =>
      slot ? [slot.previewUrl] : [],
    );
    const closeForm = () => {
      resetComposer({ keepPreviews: true });
      setComposerOpen(false);
    };
    if (!inForm) closeForm();
    const savingMsg: DropMsg = {
      ok: true,
      text: "Cheers. Saving your Pint Drop…",
      links: [{ href: "/social", label: "Open Social" }],
      accountRevision: submittedAccountRevision,
    };

    // A saved wrapper keeps its client ID. Cancellation owns only the original pending row.
    const isAbandonedDrop = (drop: Pick<DropWithPhotos, "id" | "optimistic">) =>
      drop.id === optimisticDrop.id &&
      ["pending", "uploading"].includes(drop.optimistic?.state ?? "");
    const disposeAbandonedSubmission = () => {
      if (publishToFeed) {
        updateOptimisticFeedStorage((current) =>
          current.filter((entry) => !isAbandonedDrop(entry.drop)),
        );
      }
      setDropsByVenueId((current) => {
        const next = new Map(current);
        next.set(venueId, (next.get(venueId) ?? []).filter((drop) => !isAbandonedDrop(drop)));
        return next;
      });
      handedOffPreviews.forEach(revokePreview);
    };

    const setOptimisticRow = (optimistic: DropWithPhotos["optimistic"]) => {
      setDropsByVenueId((current) => {
        const next = new Map(current);
        next.set(
          venueId,
          (next.get(venueId) ?? []).map((drop) =>
            drop.id === optimisticDrop.id ? { ...drop, optimistic } : drop,
          ),
        );
        return next;
      });
    };

    const markFailed = (message: string) => {
      if (submittedAccountRevision !== readProviderAccountRevision()) return;
      if (publishToFeed) {
        updateOptimisticFeedStorage((current) => failOptimisticSpill(current, clientRequestId, message));
      }
      setOptimisticRow({ state: "failed", message, uploadProgress: null, canRetry: true, clientRequestId });
      restorePintDropDraft(safeSessionStorage(), venueId, heldDraft);
      if (movedOn()) return;
      setDropMsg({ ok: false, text: message, retry: { venueId, send: resend, ownsForm: holdsForm() } });
    };

    /** The post is saved. Its form and its draft go, and a newer one stays. */
    const settleForm = () => {
      if (holdsForm() && holds(post)) {
        clearPintDropDraft(safeSessionStorage(), venueId);
        closeForm();
      }
      takeBackPintDropDraft(safeSessionStorage(), venueId, clientRequestId);
    };

    // The key is on the server with other details, so the first try did arrive.
    const markAlreadyPosted = () => {
      heldPricePosted(clientRequestId);
      if (publishToFeed) updateOptimisticFeedStorage((current) => current.filter((entry) => entry.clientRequestId !== clientRequestId));
      setDropsByVenueId((current) => new Map(current).set(venueId, (current.get(venueId) ?? []).filter((drop) => drop.id !== optimisticDrop.id)));
      forget(clientRequestId);
      settleForm();
      refreshVenueDrops(venueId);
      setDropMsg({ ok: true, text: PINT_DROP_ALREADY_POSTED });
    };

    /** Sends the same post with the same key. A composer that shows this post again closes, as it did the first time. */
    async function resend() {
      if (!holdsForm()) {
        resent = true;
        if (holds({ ...post, inForm: false })) closeForm();
      }
      if (sending) setDropMsg(savingMsg);
      return send();
    }

    // multipart/form-data — do NOT set Content-Type, the browser adds the boundary.
    body.set("clientRequestId", clientRequestId);
    body.set("venueId", venueId);
    body.set("handle", submittedHandle);
    body.set("drink", submittedDrink);
    // The SERVING the price is about (battle test D04). Always sent, so
    // the server never has to infer a measure from the drink text.
    body.set("measure", submittedMeasure.measure);
    body.set("measureLabel", submittedMeasure.measureLabel);
    body.set("priceGbp", submittedPrice);
    // Free-text "with" names are folded into the note ("with Jo, Dan");
    // @handles are structured tags sent after the drop saves. See
    // lib/spill.ts and lib/pintDropWithTags.ts.
    body.set("passedDownNote", passedDownNote);
    body.set("era", submittedEra);
    body.set("visibility", submittedVisibility);
    // Repeated field entries — the route also accepts one comma-separated
    // value; the server re-filters against its allowlist either way.
    for (const tag of submittedVibeTags) body.append("vibe_tags", tag);
    if (submittedRating !== null) body.set("rating", String(submittedRating));
    if (trainFields) {
      body.set("leaveByIso", trainFields.leaveByIso);
      body.set("lastTrainDecision", trainFields.lastTrainDecision);
    }

    const post = { requestId: clientRequestId, venueId, accountRevision: submittedAccountRevision, sent, draft: heldDraft, inForm, resend };
    // A rated form that closed while its post was out leaves the answer to the row, until a resend asks for it.
    let resent = false;
    const movedOn = () => inForm && !resent && !holdsForm();
    let sending = false;
    // The retry closure below reuses this submission.
    if (hasPositivePrice(submittedPrice)) trackEvent("pint_drop_price_attempted");
    let priceContributionTracked = false;
    const send = async () => {
      if (sending || submittedAccountSignal.aborted) return;
      sending = true;
      remember({ ...post, inForm: holdsForm() });
      if (holdsForm()) setSubmitting(true);
      else takeBackPintDropDraft(safeSessionStorage(), venueId, clientRequestId);
      setDropMsg(savingMsg);
      submittedAccountSignal.addEventListener("abort", disposeAbandonedSubmission, { once: true });
      try {
        const response = await authedActionFetch("/api/pint-drops", { method: "POST", body, signal: submittedAccountSignal }, { requiresIdentity: true });
        const data = await response.json().catch(() => null);
        const scope = { requestId: clientRequestId, accountRevision: readProviderAccountRevision() };
        const answered = transitionPintDropSubmission(
          startPintDropSubmission(clientRequestId, submittedAccountRevision),
          response.ok
            ? { type: "succeeded", ...scope, dropId: String(data?.drop?.id ?? "") }
            : { type: "failed", ...scope, message: errorMessageFrom(data, pintDropFailureFallback(response.status, "Could not save that drop.")), canRetry: true },
        );
        if (answered.phase === "posting") return;
        if (answered.phase === "failed") {
          if (data?.code === "IDEMPOTENCY_CONFLICT") markAlreadyPosted();
          else markFailed(answered.message);
          return;
        }
        heldPricePosted(clientRequestId);
        writeLastLoggedDrink(safeLocalStorage(), user?.id ?? null, submittedDrink);
        const unsaved = unsavedPartLine(submittedRating, data);
        if (data.communityPriceSaved) onPubPriceSaved(venueId);
        const savedPriceGbp = (data.drop as { priceGbp?: unknown } | null | undefined)?.priceGbp;
        priceContributionTracked = trackPintDropPriceOnce(savedPriceGbp, priceContributionTracked);
        trackEvent("night_moment_saved", { kind: "pint_drop", visibility: submittedVisibility });
        notifyCheapPintPingQualified();

        const reconciledDrop = {
          ...(data.drop as PintDropDTO),
          venueName: options?.venueName,
          venueMapUrl: venueMapUrl(venueId),
        };
        if (publishToFeed) {
          updateOptimisticFeedStorage((current) =>
            reconcileOptimisticSpill(current, clientRequestId, reconciledDrop),
          );
        }
        setDropsByVenueId((current) => {
          const next = new Map(current);
          next.set(venueId, [
            data.drop,
            ...(next.get(venueId) ?? []).filter((drop) => drop.id !== optimisticDrop.id && drop.id !== data.drop.id),
          ]);
          return next;
        });
        if (!unsaved) {
          handedOffPreviews.forEach(revokePreview);
          forget(clientRequestId);
        }
        void proposeWithTagsForDrop(data.drop, submittedWithHandles);

        const venueLabel = options?.venueName ?? unresolvedVenueLabel(venueId);
        // Loop 2: if a Round is open, append this pub as a stop (existing
        // addStop API). Fail-soft — the drop already landed.
        const addedToNight = await appendPintDropStopToActiveRound({
          round: submittedRound,
          currentUserId: getCurrentUserId,
          venueId,
          venueName: venueLabel,
          drop: data.drop,
        });
        if (submittedAccountRevision !== readProviderAccountRevision()) return;
        const moved = movedOn();
        if (!unsaved) settleForm();
        if (moved) return;

        const links: NonNullable<DropMsg["links"]> = [
          { href: "/social", label: "Open Social" },
        ];
        if (addedToNight) {
          links.push({
            href: barTabPath(venueId),
            label: "Bar tab",
          });
          const cleanHandle = submittedRound?.handle.replace(/^@+/, "") ?? "";
          if (cleanHandle) {
            links.push({ href: profilePath(cleanHandle), label: "Your profile" });
          }
        }
        // What the second-reporter pass answered. A mint changes the standing of
        // BOTH rows of the pair, and the row this browser holds for the earlier
        // report predates it, so the lane is re-read rather than patched by hand.
        const outcome = parseConfirmationOutcome(data.confirmationOutcome);
        rereadLaneOnMint(outcome, () => refreshVenueDrops(venueId));
        setDropMsg({
          ok: !unsaved,
          saved: unsaved ? undefined : { requestId: clientRequestId, publicVenueId: data.drop.visibility === "public" ? venueId : undefined },
          text: unsaved ?? dropReceiptText(addedToNight, outcome, submittedPrice, dropReceiptWait(data), currencyForVenueId(venueId)),
          pointsEarned: readAwardedPricePoints(data.pointsEarned),
          retry: unsaved ? { venueId, send: resend, ownsForm: holdsForm() } : undefined,
          links,
          census: isPricedWrite(submittedPrice),
          receipt: receiptShareFromSavedDrop(data.drop, venueLabel),
          accountRevision: submittedAccountRevision,
        });
      } catch {
        markFailed(PINT_DROP_UNCONFIRMED);
      } finally {
        sending = false;
        if (submittedAccountRevision === readProviderAccountRevision() && holdsForm()) setSubmitting(false);
        submittedAccountSignal.removeEventListener("abort", disposeAbandonedSubmission);
      }
    };
    return send();
  }

  async function reportDrop(_venueId: string, id: string) {
    if (reportsInFlight.current.has(id)) return;
    reportsInFlight.current.add(id);
    // Optimistic hide — moderation is minimal, no reason UI. The hide is a
    // filter over every read, so no refresh can bring the drop back. Only a
    // failed report does.
    setReportedDropIds((current) => new Set(current).add(id));
    const unhide = (text: string) => {
      reportsInFlight.current.delete(id);
      setReportedDropIds((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
      setDropMsg({ ok: false, text: offlineOrMessage(text) });
    };
    try {
      // `actor` is the device's stable anon id (same attribution reactions and
      // comments use) — the server hashes it into the per-actor report key, so
      // devices behind a shared IP (pub wifi / NAT) stay distinct actors.
      // Called from an event handler, so `window` exists; getAnonId() returns
      // "" when storage is unavailable and the server degrades to its shared
      // anon sentinel.
      const res = await authedActionFetch("/api/pint-drops", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "report", id, actor: getAnonId() }),
      }, { requiresIdentity: true });
      const body: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        unhide(errorMessageFrom(body, "Could not report that Pint Drop. Try again."));
        return;
      }
      setDropMsg({ ok: true, text: "Report received. That Pint Drop is hidden." });
    } catch {
      unhide("Could not report that Pint Drop. Try again.");
    }
  }

  // Reset composer chrome when the inspected venue changes.
  const closeComposer = useCallback(() => {
    setDropMsg(null);
    setComposerOpen(false);
    setConfirmSeed(null);
  }, [setDropMsg, setComposerOpen]);

  const shownDrops = useMemo(() => withoutReportedDrops(dropsByVenueId, reportedDropIds), [dropsByVenueId, reportedDropIds]);
  const mapDropsByVenueId = useMemo(
    () => (mapVenues ? filterMapPintDropEntries(mapVenues, shownDrops) : shownDrops),
    [mapVenues, shownDrops],
  );
  /** The drop lane of one pub, also of a national pub, which has no row in the map's own list. */
  const dropTrustOf = useCallback((venueId: string) => pintTrustSignalFields(pintTrustFor(shownDrops.get(venueId) ?? [])), [shownDrops]);

  // A "Cheaper now" claim ends with its 24-hour window, not the next drop read.
  const [priceFallClock, setPriceFallClock] = useState(0);
  const venueSignals = useMemo(() => {
    const signals = new Map<
      string,
      {
        hasPintDrops: boolean;
        dropCount: number;
        /** THE trust state of the drop lane (lib/pintTrust.ts), read once. */
        pintTrust: PintTrustState;
        latestContributorPrice: number | null;
        /**
         * Epoch ms that contributor price was logged, or null. Carried so a
         * freshest-wins merge (community price submissions) can tell which
         * observation is actually newer instead of guessing.
         */
        latestContributorAt: number | null;
        /** Display-only demo price for pin colour when the slim index has null cheapestPrice. */
        latestDemoPrice: number | null;
        /** The venue's live confirmation as priceStandingFor takes it, or null. */
        confirmedPrice: ConfirmedPriceInput | null;
        /** A report that has NOT earned the map, for the sheet alone. */
        provisionalContributorPrice: number | null;
        /** Epoch ms that provisional report was logged, or null. */
        provisionalContributorAt: number | null;
        /** The handle behind the provisional figure when it is unchecked, or null. */
        uncheckedBy: string | null;
        /** The figures this pub's drinkers disagree about, for the sheet and
         *  the peek. Never a band, a bucket or a pin figure: two prices have
         *  no one number (lib/pintDropAgreement.ts). */
        disputedPrices: PintPriceSplit | null;
        /** Epoch ms the freshest of those was logged, or null. */
        disputedAt: number | null;
        /** The pint that got cheaper here (lib/priceFall.ts), or null. */
        priceFall: PriceFall | null;
      }
    >();
    void priceFallClock; // a tick re-reads the time for priceFallFor
    const now = new Date();
    for (const [venueId, venueDrops] of mapDropsByVenueId) {
      // ONE READING of the drop lane (lib/pintTrust.ts), projected into every
      // drop-lane field of the signal. What has earned the map, what is one
      // report short, what is aged and whether the server minted a
      // confirmation are four answers to one question, and they used to be
      // asked here as four separate calls. The order inside that reading is
      // the point: the minted confirmation comes first because the browser is
      // not shown an anonymous drop's authority key (#1440), so the client
      // re-derivation alone left the pin greyer than the venue sheet.
      //
      // Demo seeds never feed any of it. A lone organic drop feeds the
      // provisional fields only: AGENTS.md pin law, "an uncorroborated report
      // cannot reach either lane" (band or printed figure).
      const trust = pintTrustSignalFields(pintTrustFor(venueDrops));
      // Pin colour fallback only: when a city pack has null cheapestPrice,
      // a demo seed can still tint the pin. Never merges into venue.cheapestPrice.
      const latestDemoPrice =
        venueDrops.find(
          (drop) => drop.provenance === "demo" && typeof drop.priceGbp === "number",
        )?.priceGbp ?? null;
      // dropCount/hasPintDrops match the map halo: any visible drop counts
      // (seeds included) so the "has drops" signal is consistent everywhere.
      signals.set(venueId, {
        hasPintDrops: venueDrops.length > 0,
        dropCount: venueDrops.length,
        latestDemoPrice,
        ...trust,
        priceFall: priceFallFor(venueId, venueDrops, now),
      });
    }
    return signals;
  }, [mapDropsByVenueId, priceFallClock]);
  useEffect(() => {
    const claimed = [...venueSignals].filter(([, signal]) => signal.priceFall);
    if (claimed.length === 0) return;
    // Rebuild only when a claim has ended, so pins are not re-read each minute.
    const timer = window.setInterval(() => {
      const now = new Date();
      const ended = claimed.some(([venueId]) => !priceFallFor(venueId, mapDropsByVenueId.get(venueId) ?? [], now));
      if (ended) setPriceFallClock(now.getTime());
    }, PRICE_FALL_CLOCK_MS);
    return () => window.clearInterval(timer);
  }, [venueSignals, mapDropsByVenueId]);

  return {
    dropsByVenueId: mapDropsByVenueId,
    cityDropStatus,
    venueDropStatus,
    venueSignals,
    dropTrustOf,
    refreshVenueDrops,
    refreshAllDrops,
    retryCityDrops,
    handle,
    setHandle,
    accountHandle,
    accountId: signedIn && identityReady ? user?.id ?? null : null,
    authConfigured,
    signedIn,
    identityReady,
    composerOpen,
    setComposerOpen,
    dealComposerOpen,
    setDealComposerOpen,
    closeComposer,
    priceSeed: priceSeed ?? confirmSeed,
    seedComposerPrice,
    dropForm,
    setDropForm,
    vibeTags,
    setVibeTags,
    toggleVibeTag,
    rating,
    setRating,
    visibility,
    setVisibility,
    pintPhoto,
    venuePhoto,
    receiptPhoto,
    pintInputRef,
    venueInputRef,
    setDropMsg,
    pickPhoto,
    removePhoto,
    resetComposer,
    submitting,
    resendOf,
    dropMsg: dropMsg && dropMsg.accountRevision === accountRevision ? dropMsg : null,
    submitDrop,
    reportDrop,
  };
}

export type PintDropsState = ReturnType<typeof usePintDrops>;
