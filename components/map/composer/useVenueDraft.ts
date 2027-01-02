import { useSearchParams } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";

import {
  PINT_DROP_SIGN_IN_RETURN_PARAM,
  pintDropDraftForPersistence,
  isEmptyPintDropDraft,
  readPintDropDraft,
  readLastLoggedDrink,
  readLoggedDrink,
  takePintDropSignInHandoff,
  writeLastLoggedDrink,
  seededPintDropDraftForm,
  writePintDropDraft,
  clearPintDropDraft,
  pintDropExtrasUnchanged,
  type PintDropDraft,
  type PintDropDraftForm,
} from "@/lib/pintDropDraft";
import { authedActionFetch } from "@/lib/authedFetch";
import { readProviderAccountRevision } from "@/lib/authProviderRevision";
import { deviceAccountOwner, readDeviceAccountSessionRevision } from "@/lib/deviceAccountIdentity";
import { hasPositivePrice } from "@/lib/pintDropReceipt";
import { trackEvent } from "@/lib/analytics";
import { markPubmaxTiming } from "@/lib/performanceMarks";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";
import { noteTypedWork } from "@/lib/tabNotes";
import { pintDropBeerFromSearch, pintDropServingFromSearch, type PintDropServing } from "@/lib/pintDropServing";
import { DEFAULT_DRINK_MEASURE } from "@/lib/drinkMeasure";
import type { PintDropRating } from "@/lib/pintDropRating";
import { dropLogParamFromUrl } from "@/components/map/pubmap/mapSessionSupport";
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
  /** Set once a saved price filled the form. Its drink is the person's own answer, also when they named none. */
  savedInForm: RefObject<string | null>;
};

/**
 * Owns the venue-scoped draft lifecycle: hydrate on venue switch, persist on
 * every edit, and gate the composer's first interactive paint. Returns
 * the beer report layout and `draftReady` — false until the current venue's saved draft has hydrated.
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
  savedInForm,
}: UseVenueDraftArgs) {
  const revision = readDeviceAccountSessionRevision();
  const [beerReport, setBeerReport] = useState(false);
  // The map can make its Back entry before this form mounts. Read the same
  // request as the map, without rehydrating typed fields on every URL change.
  const request = useSearchParams();
  const readRequest = useEffectEvent(() => {
    const live = new URLSearchParams(window.location.search);
    if (!live.has("log") && request?.get("log") === "1" &&
      live.get("sel") === venueId && request.get("sel") === venueId &&
      live.get("brand") && live.get("brand") === request.get("brand")) {
      return request;
    }
    return live;
  });
  const seededServing = useRef<PintDropServing | null>(null);
  // Each form that this hook filled, with the draft it came from. An edit makes a new form, even one with the same values.
  const untouched = useRef(new WeakMap<PintDropDraftForm, PintDropDraft | null>());
  // Any edit since this hook filled the form, also one that was undone.
  const edited = useRef(false);
  // The link's own seed leaves the address while the composer is open.
  const linkSeed = useRef<{ venueId: string; price: string | null; serving: PintDropServing | null; beerReport: boolean } | null>(null);
  const [draftReadyVenueId, setDraftReadyVenueId] = useState<string | null>(null);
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
      const params = readRequest();
      const handoff = accountId
        ? takePintDropSignInHandoff(safeLocalStorage(), venueId, params.get(PINT_DROP_SIGN_IN_RETURN_PARAM))
        : null;
      const draft = handoff ?? readPintDropDraft(safeSessionStorage(), venueId);
      if (!active) return;
      resetComposer();
      const ownedAccount = accountId && deviceAccountOwner(safeLocalStorage()) === accountId ? accountId : null;
      const requestedBeer = pintDropBeerFromSearch(params, venueId);
      const beer = draft ? null : requestedBeer;
      const held = linkSeed.current?.venueId === venueId ? linkSeed.current : null;
      const namedReport = !draft && (beer !== null || (!params.has("log") && held?.beerReport === true));
      setBeerReport(namedReport);
      const serving = beer ?? pintDropServingFromSearch(params, venueId) ?? held?.serving ?? null;
      const price = priceSeed ?? held?.price ?? null;
      linkSeed.current = { venueId, price, serving, beerReport: namedReport };
      const remembered = draft || serving ? null : readLastLoggedDrink(safeLocalStorage(), ownedAccount);
      // A price that came with the door is for a pint. The last drink joins it only when it was a pint.
      const lastDrink = price && remembered?.measure !== DEFAULT_DRINK_MEASURE ? null : remembered;
      const servingSeed = serving ?? lastDrink;
      seededServing.current = draft ? null : servingSeed;
      const seeded = seededPintDropDraftForm(draft?.form ?? null, price, servingSeed);
      if (seeded) untouched.current.set(seeded, draft);
      edited.current = false;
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
      // Consume a named beer only after the correct pub has read the request.
      // A refresh keeps the selection and filter without reopening the form.
      if (requestedBeer && !params.has("contribute")) dropLogParamFromUrl();
      if (!draft && !serving && !remembered && ownedAccount) {
        const accountRevision = readProviderAccountRevision();
        const expected = seeded ?? { drink: "", measure: DEFAULT_DRINK_MEASURE };
        void authedActionFetch("/api/pint-drops?ownLatestDrink=1", {}, { requiresIdentity: true })
          .then((response) => response.ok ? response.json() : null)
          .then((data: { latestDrink?: unknown } | null) => {
            if (!active || accountRevision !== readProviderAccountRevision() || deviceAccountOwner(safeLocalStorage()) !== ownedAccount) return;
            const drink = readLoggedDrink(data?.latestDrink);
            if (!drink || readLastLoggedDrink(safeLocalStorage(), ownedAccount)) return;
            writeLastLoggedDrink(safeLocalStorage(), ownedAccount, drink);
            setDropForm((current) => {
              if (current.drink !== expected.drink || current.measure !== expected.measure || savedInForm.current) return current;
              if (current.price && drink.measure !== DEFAULT_DRINK_MEASURE) return current;
              seededServing.current = drink;
              const next = { ...current, ...drink };
              if (untouched.current.has(current)) untouched.current.set(next, null);
              return next;
            });
          }).catch(() => undefined);
      }
    }
    void hydrateVenueDraft();
    return () => {
      active = false;
    };
  }, [venueId, priceSeed, accountId, savedInForm, resetComposer, setDropForm, setVisibility, setVibeTags, setRating]);

  useEffect(() => {
    if (revision !== readDeviceAccountSessionRevision() || draftReadyVenueId !== venueId) return;
    const draft = pintDropDraftForPersistence({
      form: dropForm,
      rating,
      visibility,
      vibeTags,
      updatedAt: new Date().toISOString(),
    }, transientVoiceNoteBaseline);
    const stored = untouched.current.get(dropForm);
    if (!edited.current && stored !== undefined && pintDropExtrasUnchanged(draft, stored)) {
      if (stored) writePintDropDraft(safeSessionStorage(), venueId, stored);
      else clearPintDropDraft(safeSessionStorage(), venueId);
      return;
    }
    edited.current = true;
    linkSeed.current = null;
    const serving = seededServing.current;
    const unchangedServing = serving && draft.form.drink === serving.drink
      && draft.form.measure === serving.measure && draft.form.measureLabel === serving.measureLabel;
    const withoutSeed = { ...draft, form: { ...draft.form, drink: "" } };
    writePintDropDraft(safeSessionStorage(), venueId,
      unchangedServing && isEmptyPintDropDraft(withoutSeed) ? withoutSeed : draft);

  }, [revision, venueId, draftReadyVenueId, dropForm, transientVoiceNoteBaseline, visibility, vibeTags, rating]);

  // What was typed and not stored goes with the form.
  useEffect(() => () => noteTypedWork("price", false), []);

  useEffect(() => {
    if (draftReady) markPubmaxTiming("pubmax:composer-interactive");
  }, [draftReady]);

  return { draftReady, beerReport };
}
