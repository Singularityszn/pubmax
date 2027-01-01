"use client";

import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { ICON_SIZE } from "@/lib/iconScale";
import { ChevronDown, RefreshCw, Send } from "lucide-react";

import {
  QUICK_ADD_PRICES_GBP,
  SPILL_EXTRAS_TOGGLE_LABEL,
  SPILL_LOG_ACTION_BUSY_LABEL,
  SPILL_LOG_ACTION_LABEL,
  SPILL_SIGNED_OUT_DOOR_LINE,
  spillHasSubmissionEvidence,
  spillExtrasStartOpen,
} from "@/lib/spill";
import {
  buildSpillPreview,
  mergePriceChips,
  resolveDestination,
  type SpillDestination,
} from "@/lib/spillPreview";
import { trackEvent } from "@/lib/analytics";
import { haptic } from "@/lib/nativeHaptics";
import { hasPositivePrice, isPricedWrite } from "@/lib/pintDropReceipt";
import { markPubmaxTiming } from "@/lib/performanceMarks";
import type { LastPintDecision } from "@/lib/tfl";
import type { PintDropsState } from "@/components/map/usePintDrops";
import PintDropMessage from "@/components/map/PintDropMessage";
import VenuePriceFarAsk from "@/components/map/VenuePriceFarAsk";
import { ComposerFields } from "@/components/map/composer/ComposerFields";
import { ComposerPriceStep } from "@/components/map/composer/ComposerPriceStep";
import { SpillCameraStep } from "@/components/map/composer/SpillCameraStep";
import { SpillDesktopCapture } from "@/components/map/composer/SpillDesktopCapture";
import { SpillPreviewCard } from "@/components/map/composer/SpillPreviewCard";
import { SpillReceiptStep } from "@/components/map/composer/SpillReceiptStep";
import { SpillStarField } from "@/components/map/composer/SpillStarField";
import { useActiveRound } from "@/components/map/composer/useActiveRound";
import { useFarPriceAsk } from "@/components/map/composer/useFarPriceAsk";
import { useIsMobileComposer } from "@/components/map/composer/useIsMobileComposer";
import { useSpeechDictation } from "@/components/map/composer/useSpeechDictation";
import { useVenueDraft } from "@/components/map/composer/useVenueDraft";
import { pintDropAuthorValue } from "@/lib/pintDropComposerIdentity";
import { isPintDropRating } from "@/lib/pintDropRating";
import { PINT_DROP_SIGN_IN_RETURN_PARAM, pintDropDraftForPersistence, writePintDropSignInHandoff } from "@/lib/pintDropDraft";
import { safeLocalStorage } from "@/lib/safeStorage";
import { heldPostRefusal, heldPriceHasMark, HELD_POST_REFUSED, HELD_PRICE_BLOCKED_LINE, holdPrice, markHeldPriceInTab } from "@/lib/heldPrice";
import { pintComposerReturn, pintDoorPrice } from "@/lib/heldPriceDoor";
import { validateCommunityPrice } from "@/lib/communityPrice";
import { currencyForVenueId, currencySymbol } from "@/lib/formatGbp";
import { PINT_DROP_MAX_PRICE } from "@/lib/pintDropShared";
import { DEFAULT_DRINK_MEASURE } from "@/lib/drinkMeasure";
import HeldPriceCard, { HeldPriceNote } from "@/components/map/HeldPriceCard";
import { useHeldPrice } from "@/components/map/useHeldPrice";
import {
  forgetGuestPriceWasCleared,
  guestPriceWasCleared,
  readDeviceAccountSessionRevision,
  subscribeDeviceAccountSession,
} from "@/lib/deviceAccountIdentity";
import "./spillComposer.css";
import "./composer/priceFirstAction.css";

type PintDropComposerProps = {
  venueId: string;
  state: PintDropsState;
  /** Optional pub name for the preview card scrim; the composer degrades
   *  gracefully to a generic label when the seam doesn't pass one. */
  venueName?: string;
  /** Live Last Pint decision from the Getting-home tab (Wave G1). When a
   *  genuine live kind + leave-by exist, submit stamps them on the Spill. */
  lastTrainDecision?: LastPintDecision | null;
  /** The pub's recorded pint, or null when it has only an estimate. */
  recordedPintGbp?: number | null;
};

function needsHandleToPost(authConfigured: boolean, signedIn: boolean, identityReady: boolean, accountOwned: boolean): boolean {
  return authConfigured && signedIn && identityReady && !accountOwned;
}

function subscribeMapLocation(onChange: () => void): () => void {
  window.addEventListener("popstate", onChange);
  return () => window.removeEventListener("popstate", onChange);
}
function readMapLocation(): string { return `${window.location.pathname}${window.location.search}`; }
function serverMapLocation(): string { return "/map"; }

export default function PintDropComposer(props: PintDropComposerProps) {
  const revision = useSyncExternalStore(
    subscribeDeviceAccountSession,
    readDeviceAccountSessionRevision,
    () => 0,
  );
  // True for the rest of this visit once somebody else's draft went.
  const cleared = useSyncExternalStore(subscribeDeviceAccountSession, guestPriceWasCleared, () => false);
  const [draftCleared, setDraftCleared] = useState(false);
  if (cleared && !draftCleared) setDraftCleared(true);
  useEffect(() => { if (draftCleared) forgetGuestPriceWasCleared(); }, [draftCleared]);
  return <AccountPintDropComposer key={revision} {...props} draftCleared={draftCleared} />;
}

function AccountPintDropComposer({
  venueId,
  state,
  venueName,
  lastTrainDecision = null,
  recordedPintGbp = null,
  draftCleared,
}: PintDropComposerProps & { draftCleared: boolean }) {
  const mapLocation = useSyncExternalStore(subscribeMapLocation, readMapLocation, serverMapLocation);
  const {
    handle,
    accountHandle,
    accountId,
    authConfigured,
    signedIn,
    identityReady,
    setHandle,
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
    dropMsg,
    submitDrop,
    resendOf,
    venueSignals,
    priceSeed,
  } = state;
  const author = pintDropAuthorValue({
    accountHandle,
    draftHandle: handle,
    signedIn,
    identityReady,
    authRequired: authConfigured,
  });

  const [handoffToken] = useState(() => crypto.randomUUID());
  const maxTagsReached = vibeTags.length >= 4;
  const [transientVoiceNote, setTransientVoiceNote] = useState<{ venueId: string; typedBaseline: string } | null>(null);
  const transientVoiceNoteBaseline = transientVoiceNote?.venueId === venueId ? transientVoiceNote.typedBaseline : null;

  useEffect(() => {
    markPubmaxTiming("pubmax:composer-mounted");
  }, []);

  const savedInForm = useRef<string | null>(null);
  const draftRating = isPintDropRating(rating) ? rating : undefined;
  const { draftReady, beerReport } = useVenueDraft({
    venueId,
    resetComposer,
    setDropForm,
    setVisibility,
    setVibeTags,
    setRating,
    rating: draftRating,
    dropForm,
    visibility,
    vibeTags,
    transientVoiceNoteBaseline,
    priceSeed,
    accountId,
    savedInForm,
  });

  const held = useHeldPrice(venueId, "beer");
  const saved = held?.fromToday ? held : null;
  // The saved price on this form. It outlives the record, so a tap after another tab posted it is refused.
  const [formSavedId, setFormSavedId] = useState<string | null>(null);
  if (saved?.owner && formSavedId !== saved.id) setFormSavedId(saved.id);
  // The amount, the drink and the serving come back together and once. After that the form is the person's,
  // and so is the draft that this tab kept of it.
  useEffect(() => {
    if (!draftReady || !saved?.owner || savedInForm.current === saved.id) return;
    savedInForm.current = saved.id;
    const takenBefore = heldPriceHasMark(saved.id, "restored");
    markHeldPriceInTab(saved.id, "restored");
    const { priceGbp: price, serving = { drink: "", measure: DEFAULT_DRINK_MEASURE, measureLabel: "" } } = saved;
    setDropForm((form) => takenBefore && form.price !== "" ? form : { ...form, price, ...serving });
  }, [draftReady, saved, setDropForm]);
  // A price from another day must not wait in the form, one tap from going up as today's.
  const stalePrice = held && !saved ? held.priceGbp : null;
  useEffect(() => {
    if (draftReady && stalePrice) setDropForm((form) => Number(form.price) === Number(stalePrice) ? { ...form, price: "" } : form);
  }, [draftReady, stalePrice, setDropForm]);
  const [justSaved, setJustSaved] = useState(false);
  const clearPrice = () => setDropForm((form) => ({ ...form, price: "" }));

  const mobile = useIsMobileComposer();

  const { speechSupported, listening, error: speechError, toggleListening } = useSpeechDictation({
    note: dropForm.note,
    setDropForm,
    onTranscript: (typedBaseline) => setTransientVoiceNote((current) =>
      current?.venueId === venueId ? current : { venueId, typedBaseline }),
  });

  const hasActiveRound = useActiveRound();

  // Price quick-adds: the venue's last-known contributor price leads (fastest
  // one-tap on the pub's real recent price), de-duped against the common points.
  const lastKnownPrice = venueSignals.get(venueId)?.latestContributorPrice ?? null;
  const priceQuickAdds = useMemo(
    () => mergePriceChips(QUICK_ADD_PRICES_GBP, lastKnownPrice),
    [lastKnownPrice],
  );

  const { formRef, priceInputRef, ask: farAsk, holdsSubmit } = useFarPriceAsk({
    venueId,
    price: dropForm.price,
    measure: dropForm.measure,
    latestGbp: lastKnownPrice ?? venueSignals.get(venueId)?.provisionalContributorPrice ?? null,
    recordedPintGbp,
  });

  function clearRemovedPrice() {
    setFormSavedId(null);
    clearPrice();
    requestAnimationFrame(() => priceInputRef.current?.focus());
  }

  // The currently-selected destination chip (derived from visibility so the
  // segmented visibility control and the chips can't disagree). When two chips
  // share a visibility (Family Table + Ledger both → legacy) we keep an explicit
  // selection so the writer's intent survives; a raw visibility change from the
  // segmented control clears the chip highlight.
  const [destination, setDestination] = useState<SpillDestination | null>(null);

  function chooseDestination(key: SpillDestination) {
    const resolved = resolveDestination(key, hasActiveRound);
    if (!resolved.enabled) return; // Disabled chip (e.g. My Round with no Round).
    setDestination(key);
    setVisibility(resolved.visibility);
  }

  // ── Price-first door: the optional half behind one disclosure ─────────────
  // The composer opens on price + drink + Log it. Photo, story, vibes and
  // visibility wait behind the extras toggle. A recovered draft that already
  // carries extras content re-opens the section so nothing written is hidden.
  const [extrasOpen, setExtrasOpen] = useState(false);
  const [extrasDecidedVenueId, setExtrasDecidedVenueId] = useState<string | null>(null);
  const extrasId = useId();
  if (draftReady && extrasDecidedVenueId !== venueId) {
    // React adjust-state-during-render pattern (the useVenueDraft idiom): the
    // hydration moment decides the initial disclosure state, once per venue.
    // Later edits happen inside an already-open section.
    setExtrasDecidedVenueId(venueId);
    setExtrasOpen(
      spillExtrasStartOpen({
        price: dropForm.price,
        note: dropForm.note,
        withWho: dropForm.withWho,
        era: dropForm.era,
        vibeTags,
        hasPhoto: Boolean(pintPhoto || venuePhoto),
        visibility,
      }),
    );
  }

  const hasSubmissionEvidence = spillHasSubmissionEvidence({
    price: dropForm.price,
    note: dropForm.note,
    withWho: dropForm.withWho,
  });

  // The live preview model — rebuilt on every keystroke, purely (lib/spillPreview).
  const preview = useMemo(
    () =>
      buildSpillPreview({
        venueId,
        handle: author.handle,
        price: dropForm.price,
        note: dropForm.note,
        withWho: dropForm.withWho,
        drink: dropForm.drink,
        era: dropForm.era,
        visibility,
        venueName: venueName ?? "this pub",
        hasPhoto: Boolean(pintPhoto),
      }),
    [
      author.handle,
      dropForm.price,
      dropForm.note,
      dropForm.withWho,
      dropForm.drink,
      dropForm.era,
      visibility,
      venueId,
      venueName,
      pintPhoto,
    ],
  );

  if (!draftReady) {
    return (
      <form
        className="dropComposer spillComposer"
        aria-busy="true"
        aria-label="Log a price"
      >
        <p className="description muted">Loading your draft…</p>
      </form>
    );
  }

  const resend = hasSubmissionEvidence ? resendOf(venueId) : null;
  const signedOutGate = authConfigured && !signedIn;
  const handleGate = needsHandleToPost(authConfigured, signedIn, identityReady, author.accountOwned);
  // The account handoff preserves the draft, but cannot carry a file selection.
  const canAttachPhotos = !authConfigured || author.accountOwned;
  // Account at the first kept action: the sign-in returns the reader to THIS
  // composer with the figure they set, through the same `log=1&price=` door
  // the landing opens (#1462), rather than to the top of the pub's sheet.
  const signedOutReturnDoor = pintComposerReturn(venueId, saved ? pintDoorPrice(saved) : dropForm.price, mapLocation);
  const needsAccount = signedOutGate || handleGate;
  const signInToPost = `${signedOutReturnDoor}&${PINT_DROP_SIGN_IN_RETURN_PARAM}=${handoffToken}`;
  function keepDraftForSignIn() {
    writePintDropSignInHandoff(safeLocalStorage(), venueId, pintDropDraftForPersistence({
      rating: draftRating,
      form: dropForm, visibility, vibeTags, updatedAt: new Date().toISOString(),
    }, transientVoiceNoteBaseline), handoffToken);
    if (hasPositivePrice(dropForm.price)) trackEvent("pint_drop_price_sign_in_clicked");
  }
  // A story with no price has nothing to save on the device, so it still goes through sign-in first.
  const storyOnly = hasSubmissionEvidence && !isPricedWrite(dropForm.price);

  /** The price as it will be posted, or why it cannot be. */
  function checkedPrice() {
    const symbol = currencySymbol(currencyForVenueId(venueId));
    return Number(dropForm.price) > PINT_DROP_MAX_PRICE
      ? { ok: false as const, error: `${symbol}${PINT_DROP_MAX_PRICE} is the most for one drink. Check the price.` }
      : validateCommunityPrice({ venueId, drinkCategory: "beer", priceGbp: dropForm.price });
  }

  function savePriceOnDevice() {
    const { drink, measure, measureLabel } = dropForm;
    const typed = checkedPrice();
    if (!typed.ok) return setDropMsg({ ok: false, text: typed.error });
    const kept = holdPrice(typed.value, { owner: null, serving: { drink, measure, measureLabel } });
    if (!kept) return setDropMsg({ ok: false, text: HELD_PRICE_BLOCKED_LINE, links: [{ href: `/login?mode=signup&from=${encodeURIComponent(signedOutReturnDoor)}`, label: "Sign in" }] });
    setDropMsg(null);
    setJustSaved(true);
    haptic("contribution-kept");
    trackEvent("pub_price_saved_on_phone");
  }

  if (signedOutGate && saved) {
    return (
      <div className="dropComposer spillComposer">
        <div className="spillComposerIntro"><strong>{venueName ?? "This pub"}</strong></div>
        <HeldPriceCard key={saved.id} held={saved} returnTo={signInToPost} onSignIn={keepDraftForSignIn} onRemove={clearRemovedPrice} focusOnShow={justSaved} />
      </div>
    );
  }

  const ratingField = <SpillStarField rating={rating} setRating={setRating} />;

  return (
    <form
      ref={formRef}
      className="dropComposer spillComposer"
      aria-label="Log a price"
      onSubmit={(event) => {
        if (holdsSubmit(event)) return;
        if (signedOutGate) {
          event.preventDefault();
          return savePriceOnDevice();
        }
        const typed = dropForm.price.trim() ? checkedPrice() : null;
        if (typed && !typed.ok) {
          event.preventDefault();
          return setDropMsg({ ok: false, text: typed.error });
        }
        const refusal = formSavedId && !resendOf(venueId) ? heldPostRefusal(formSavedId, accountId) : null;
        if (refusal) {
          event.preventDefault();
          setFormSavedId(null);
          clearPrice();
          return setDropMsg({ ok: false, text: HELD_POST_REFUSED[refusal] });
        }
        void submitDrop(event, venueId, { venueName, lastTrainDecision }, formSavedId ?? undefined);
        // A rated post keeps its form open, and its spoken words must still not be stored.
        if (rating === null) setTransientVoiceNote(null);
      }}
    >
      <div className="spillComposerIntro">
        <strong>{venueName ?? "This pub"}</strong>
        {signedOutGate ? (
          <p className="spillSignedOutNote">{SPILL_SIGNED_OUT_DOOR_LINE}</p>
        ) : null}
        {draftCleared ? (
          <p className="spillSignedOutNote" role="status">We cleared an unfinished price to keep it private.</p>
        ) : null}
      </div>

      {held && !saved ? <HeldPriceCard held={held} returnTo={signedOutReturnDoor} onRemove={clearRemovedPrice} /> : null}
      {saved?.owner && author.canSubmit ? <HeldPriceNote held={saved} posting={submitting} onRemove={clearRemovedPrice} /> : null}

      {/* ── The price step: the first thing the composer shows ──────────── */}
      <ComposerPriceStep
        venueId={venueId}
        beerReport={beerReport}
        dropForm={dropForm}
        setDropForm={setDropForm}
        priceQuickAdds={priceQuickAdds}
        lastKnownPrice={lastKnownPrice}
        priceInputRef={priceInputRef}
      />

      {needsAccount ? null : ratingField}

      {/* THE BILL, under the price and never behind the disclosure, because it
          is evidence about this figure and nothing else. OPTIONAL since
          captain decision 9 (1 Nov 2026): Log it never waits for it, and its
          one line says what it buys rather than asking twice. */}
      {canAttachPhotos && isPricedWrite(dropForm.price) ? (
        <SpillReceiptStep
          receiptPhoto={receiptPhoto}
          pickPhoto={pickPhoto}
          removePhoto={removePhoto}
          setDropMsg={setDropMsg}
        />
      ) : null}

      {/* Author identity, compact. An account handle is the authority-bearing
          value (spec 3.3) and is shown, never edited. The typed handle input
          exists only on the keyless demo path. */}
      {author.accountOwned ? (
        <p className="spillPostingAs">
          Posting as <strong>@{author.handle.replace(/^@+/, "")}</strong>
        </p>
      ) : !authConfigured ? (
        <label className="spillTextField" htmlFor={`${extrasId}-handle`}>
          <span className="spillFieldLabel">Handle</span>
          <input
            id={`${extrasId}-handle`}
            value={handle}
            onChange={(event) => setHandle(event.target.value)}
            placeholder="@thirsty_ted"
            required
          />
        </label>
      ) : null}

      {resend?.notice ? <p className="spillSignedOutNote" role="status">{resend.notice}</p> : null}

      <div className="composerActions">
        {signedOutGate && storyOnly ? (
          <Link
            href={`/login?mode=signup&from=${encodeURIComponent(signInToPost)}`}
            className="spillSubmitLink"
            onClick={keepDraftForSignIn}
          >
            Sign in to post
          </Link>
        ) : handleGate ? (
          <Link href={`/u/you?returnTo=${encodeURIComponent(signedOutReturnDoor)}`} className="spillSubmitLink">Choose a handle to post</Link>
        ) : farAsk ? (
          <VenuePriceFarAsk {...farAsk} />
        ) : (
          <button type="submit" disabled={submitting || Boolean(dropMsg?.retry?.ownsForm && resend) || !(author.canSubmit || signedOutGate) || !hasSubmissionEvidence}>
            <Send size={ICON_SIZE.inline} /> {submitting ? SPILL_LOG_ACTION_BUSY_LABEL : SPILL_LOG_ACTION_LABEL}
          </button>
        )}
        {mobile && (pintPhoto || venuePhoto) ? (
          <button
            type="button"
            className="spillRetakeBtn"
            onClick={() => {
              if (pintPhoto) removePhoto("pint");
              if (venuePhoto) removePhoto("venue");
            }}
          >
            <RefreshCw size={ICON_SIZE.inline} /> Remove photos
          </button>
        ) : null}
        {dropMsg ? (
          <PintDropMessage msg={dropMsg} />
        ) : null}
      </div>

      {needsAccount ? (
        <>
          <p className="spillCaptureWhy">
            {signedOutGate ? "Sign in to add a photo." : "Choose a handle to add a photo."}
          </p>
          {ratingField}
        </>
      ) : null}

      {/* ── Everything else is optional, behind one disclosure ──────────── */}
      <button
        type="button"
        className="spillExtrasToggle"
        aria-expanded={extrasOpen}
        aria-controls={extrasId}
        onClick={() => setExtrasOpen((open) => !open)}
      >
        <ChevronDown size={16} aria-hidden="true" />
        {canAttachPhotos ? SPILL_EXTRAS_TOGGLE_LABEL : "Add a note"}
      </button>

      {extrasOpen ? (
        <div id={extrasId} className="spillExtras">
          {canAttachPhotos && mobile ? (
            <SpillCameraStep
              pintPhoto={pintPhoto}
              pintInputRef={pintInputRef}
              venueInputRef={venueInputRef}
              pickPhoto={pickPhoto}
              removePhoto={removePhoto}
            />
          ) : null}

          <ComposerFields
            dropForm={dropForm}
            setDropForm={setDropForm}
            vibeTags={vibeTags}
            toggleVibeTag={toggleVibeTag}
            maxTagsReached={maxTagsReached}
            visibility={visibility}
            setVisibility={setVisibility}
            hasActiveRound={hasActiveRound}
            destination={destination}
            chooseDestination={chooseDestination}
            setDestination={setDestination}
            speechSupported={speechSupported}
            listening={listening}
            speechError={speechError}
            toggleListening={toggleListening}
          />

          {/* Desktop photo pair — the classic inline slots. Skipped on mobile,
              where the camera step above already owns the photo. */}
          {canAttachPhotos && !mobile ? (
            <SpillDesktopCapture
              pintPhoto={pintPhoto}
              venuePhoto={venuePhoto}
              pintInputRef={pintInputRef}
              venueInputRef={venueInputRef}
              pickPhoto={pickPhoto}
              removePhoto={removePhoto}
            />
          ) : null}

          <SpillPreviewCard preview={preview} pintPhoto={pintPhoto} visibility={visibility} />

          {/* Notes obey the lane chosen above. A photo is served by link, and a
              link can be passed on, so the photo warning holds in every lane. */}
          <p className="consentNote">
            Only the people you choose see your note.
            {canAttachPhotos ? " Anyone with a photo’s link can open it." : null}
          </p>
        </div>
      ) : null}
    </form>
  );
}
