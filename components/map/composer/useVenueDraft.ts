import { useEffect, useRef, useState } from "react";

import {
  PINT_DROP_SIGN_IN_RETURN_PARAM,
  pintDropDraftForPersistence,
  isEmptyPintDropDraft,
  readPintDropDraft,
  readLastLoggedDrink,
  takePintDropSignInHandoff,
  writeLastLoggedDrink,
  seededPintDropDraftForm,
  writePintDropDraft,
} from "@/lib/pintDropDraft";
import { authedActionFetch } from "@/lib/authedFetch";
import { readProviderAccountRevision } from "@/lib/authProviderRevision";
import { deviceAccountOwner, readDeviceAccountSessionRevision, takeGuestPriceCleared } from "@/lib/deviceAccountIdentity";
import { hasPositivePrice } from "@/lib/pintDropReceipt";
import { trackEvent } from "@/lib/analytics";
import { markPubmaxTiming } from "@/lib/performanceMarks";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";
import { pintDropBeerFromSearch, pintDropServingFromSearch, type PintDropServing } from "@/lib/pintDropServing";
import type { PintDropRating } from "@/lib/pintDropRating";
import type { PintDropsState } from "@/components/map/usePintDrops";

type UseVenueDraftArgs = {
  venueId: string;
  resetComposer: PintDropsState["resetComposer"];
  setDropForm: PintDropsState["setDropForm"];
  setVisibility: PintDropsState["setVisibility"];
  rating: PintDropRating | undefined;
  setRating: PintDropsState["setRating"];
  setVibeTags: PintDropsState["setVibeTags"];
  dropForm: PintDropsState["dropForm"];
  visibility: PintDropsState["visibility"];
  vibeTags: PintDropsState["vibeTags"];
  transientVoiceNoteBaseline: string | null;
  /**
   * #1462 — the figure the log intent carried, or null. Applied INSIDE the
   * hydration below, because that is where a venue's fields are decided: a seed
   * written from outside is blanked by the `resetComposer()` on this venue's
   * own mount. A saved draft wins, and a draft with no price of its own still
   * takes the seed, so the door's promise survives a half-typed note.
   */
  priceSeed?: string | null;
  accountId: string | null;
};

/**
 * Owns the venue-scoped draft lifecycle: hydrate on venue switch, persist on
 * every edit, and gate the composer's first interactive paint. Returns
 * the beer report layout, `draftReady` — false until the current venue's saved draft has hydrated —
 * and `priceCleared`, true when a guest's price for this pub went because somebody else signed in.
 */
export function useVenueDraft({
  venueId,
  resetComposer,
  setDropForm,
  setVisibility,
  setVibeTags,
  rating,
  setRating,
  dropForm,
  visibility,
  vibeTags,
  transientVoiceNoteBaseline,
  priceSeed = null,
  accountId,
}: UseVenueDraftArgs) {
  const revision = readDeviceAccountSessionRevision();
  const [beerReport, setBeerReport] = useState(false);
  const seededDrink = useRef<string | null>(null);
  const seededServing = useRef<PintDropServing | null>(null);
  const seededPrice = useRef<string | null>(null);
  const [draftReadyVenueId, setDraftReadyVenueId] = useState<string | null>(null);
  const [clearedVenueId, setClearedVenueId] = useState<string | null>(null);
  if (draftReadyVenueId !== null && draftReadyVenueId !== venueId) {
    // React adjust-state-during-render pattern: block stale shared composer
    // state from painting under a newly selected pub while the venue draft
    // hydrates. The actual field reset happens in the effect below.
    setDraftReadyVenueId(null);
  }
  const draftReady = draftReadyVenueId === venueId;

  useEffect(() => {
    let active = true;
    async function hydrateVenueDraft() {
      const params = new URLSearchParams(window.location.search);
      const handoff = accountId
        ? takePintDropSignInHandoff(safeLocalStorage(), venueId, params.get(PINT_DROP_SIGN_IN_RETURN_PARAM))
        : null;
      const draft = handoff ?? readPintDropDraft(safeSessionStorage(), venueId);
      if (!active) return;
      setClearedVenueId(takeGuestPriceCleared(venueId) ? venueId : null);
      resetComposer();
      const ownedAccount = accountId && deviceAccountOwner(safeLocalStorage()) === accountId ? accountId : null;
      const beer = draft ? null : pintDropBeerFromSearch(params, venueId);
      setBeerReport(beer !== null);
      const serving = beer ?? pintDropServingFromSearch(params, venueId);
      const lastDrink = draft || serving ? null : readLastLoggedDrink(safeLocalStorage(), ownedAccount);
      seededDrink.current = lastDrink;
      seededServing.current = draft ? null : serving;
      seededPrice.current = priceSeed && !draft?.form.price ? priceSeed : null;
      const seeded = seededPintDropDraftForm(draft?.form ?? null, priceSeed, lastDrink, serving);
      if (draft) {
        writePintDropDraft(safeSessionStorage(), venueId, draft);
        if (seeded) setDropForm(seeded);
        setVisibility(draft.visibility);
        setVibeTags(draft.vibeTags);
        setRating(draft.rating ?? null);
        if (handoff && hasPositivePrice(handoff.form.price)) trackEvent("pint_drop_price_restored");
        trackEvent("draft_recovered", { kind: "pint-drop", surface: "map" });
      } else if (seeded) {
        setDropForm(seeded);
      }
      setDraftReadyVenueId(venueId);
      if (!draft && !serving && !lastDrink && ownedAccount) {
        const accountRevision = readProviderAccountRevision();
        const expectedDrink = seeded?.drink ?? "";
        void authedActionFetch("/api/pint-drops?ownLatestDrink=1", {}, { requiresIdentity: true })
          .then((response) => response.ok ? response.json() : null)
          .then((data: { latestDrink?: unknown } | null) => {
            if (!active || accountRevision !== readProviderAccountRevision() || deviceAccountOwner(safeLocalStorage()) !== ownedAccount) return;
            const drink = typeof data?.latestDrink === "string" ? data.latestDrink.trim() : "";
            if (!drink || readLastLoggedDrink(safeLocalStorage(), ownedAccount)) return;
            writeLastLoggedDrink(safeLocalStorage(), ownedAccount, drink);
            setDropForm((current) => {
              if (current.drink !== expectedDrink) return current;
              seededDrink.current = drink;
              return { ...current, drink };
            });
          }).catch(() => undefined);
      }
    }
    void hydrateVenueDraft();
    return () => {
      active = false;
    };
  }, [venueId, priceSeed, accountId, resetComposer, setDropForm, setVisibility, setVibeTags, setRating]);

  useEffect(() => {
    if (revision !== readDeviceAccountSessionRevision() || draftReadyVenueId !== venueId) return;
    const draft = pintDropDraftForPersistence({
      form: dropForm,
      rating,
      visibility,
      vibeTags,
      updatedAt: new Date().toISOString(),
    }, transientVoiceNoteBaseline);
    const serving = seededServing.current;
    const unchangedServing = serving && draft.form.drink === serving.drink
      && draft.form.measure === serving.measure && draft.form.measureLabel === serving.measureLabel;
    const uneditedDrink = unchangedServing || (seededDrink.current !== null && draft.form.drink === seededDrink.current);
    const uneditedPrice = seededPrice.current !== null && draft.form.price === seededPrice.current;
    // A seed that the person did not change is not their work, so it is not kept as a draft.
    const withoutSeed = {
      ...draft,
      form: { ...draft.form, drink: uneditedDrink ? "" : draft.form.drink, price: uneditedPrice ? "" : draft.form.price },
    };
    writePintDropDraft(safeSessionStorage(), venueId,
      (uneditedDrink || uneditedPrice) && isEmptyPintDropDraft(withoutSeed) ? withoutSeed : draft);

  }, [revision, venueId, draftReadyVenueId, dropForm, transientVoiceNoteBaseline, visibility, vibeTags, rating]);

  useEffect(() => {
    if (draftReady) markPubmaxTiming("pubmax:composer-interactive");
  }, [draftReady]);

  return { draftReady, beerReport, priceCleared: clearedVenueId === venueId };
}
