"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { readProviderAccountRevision, subscribeProviderIdentityRevision } from "@/lib/authProviderRevision";
import { recordMomentNudgeTrigger } from "@/lib/identityNudge";
import {
  claimGuestMomentDraft,
  createMomentDraft,
  deleteMomentDraft,
  isEmptyMomentDraft,
  isUntouchedMomentDraft,
  loadMomentDraft,
  MOMENT_DRAFT_CHANNEL,
  MOMENT_GUEST_OWNER,
  saveMomentDraft,
  type MomentDraftV1,
} from "@/lib/momentDraft";

type Current<T> = { current: T };

export const MOMENT_DRAFT_KEPT_LINE = "Your draft stays on this device until you save it.";
const RESTORED_LINE = "Your unfinished Moment is back.";
const CLAIM_FAILED_LINE = "Your Moment is still on this device, but we couldn't move it into your account.";
const CLAIM_WAITING_LINE = "The Moment you started before you signed in is still on this device. Save or clear this one, then bring it back.";
const CLAIM_GONE_LINE = "That Moment changed or moved in another tab. Refresh to see the latest one.";
const HANDOVER_FAILED_LINE = "This device couldn't keep your latest changes, so don't close this page. Save it now, or try again.";

export type MomentOwnerSession = { ownerKey: string; accountRevision: number; notice: string };

/**
 * Which account's composer is on screen. Every account change replaces it at
 * once, except a guest signing in: that composer stays until its accepted work
 * is on the device, then the account claims it. `accountRevision` may already
 * read one ahead while `user` is still null, because the provider answers
 * before React does.
 */
export function useMomentOwnerSession(userId: string | null): {
  session: MomentOwnerSession;
  handingOver: boolean;
  onHandedOver: (notice: string) => void;
} {
  const accountRevision = useSyncExternalStore(
    subscribeProviderIdentityRevision,
    readProviderAccountRevision,
    () => 0,
  );
  const ownerKey = userId ?? MOMENT_GUEST_OWNER;
  const [held, setHeld] = useState<MomentOwnerSession>({ ownerKey, accountRevision, notice: "" });
  const same = held.ownerKey === ownerKey && held.accountRevision === accountRevision;
  const guestStays = held.ownerKey === MOMENT_GUEST_OWNER && momentSessionCurrent(held, accountRevision);
  const session = same || guestStays ? held : { ownerKey, accountRevision, notice: "" };
  if (session !== held) setHeld(session);
  const onHandedOver = useCallback(
    (notice: string) => setHeld({ ownerKey, accountRevision, notice }),
    [accountRevision, ownerKey],
  );
  return { session, handingOver: session.ownerKey !== ownerKey, onHandedOver };
}

/** A guest's work outlives one account change, its own sign-in. An account's outlives none. */
export function momentSessionCurrent(
  session: { ownerKey: string; accountRevision: number },
  accountRevision = readProviderAccountRevision(),
): boolean {
  return accountRevision === session.accountRevision
    || (session.ownerKey === MOMENT_GUEST_OWNER && accountRevision === session.accountRevision + 1);
}

function withPreviewUrls(draft: MomentDraftV1): MomentDraftV1 {
  return {
    ...draft,
    media: draft.media.map((item) => ({
      ...item,
      objectUrl: item.blob ? URL.createObjectURL(item.blob) : null,
    })),
  };
}

/** True when the device holds what is on screen. An empty draft leaves no record. */
async function keepDraft(draft: MomentDraftV1): Promise<boolean> {
  if (isUntouchedMomentDraft(draft)) return true;
  if (!isEmptyMomentDraft(draft)) return saveMomentDraft(draft);
  await deleteMomentDraft(draft.ownerKey);
  return true;
}

type MomentDraftSessionOptions = {
  session: MomentOwnerSession;
  /** The provider has said who this is, or has given up asking. */
  ownerKnown: boolean;
  signedIn: boolean;
  handingOver: boolean;
  onHandedOver: (notice: string) => void;
  /** A photo is being picked, read or edited, and its result is not in the draft yet. */
  busy: boolean;
  handoverNotice: Current<string>;
  sessionCurrent: () => boolean;
  draft: MomentDraftV1;
  latestDraft: Current<MomentDraftV1>;
  setDraft: (draft: MomentDraftV1) => void;
  previewUrls: Current<Set<string>>;
  setMessage: (line: string) => void;
};

type Phase = "restoring" | "ready" | "claimHeld" | "handoverFailed";

/** Restores, autosaves and hands over the draft for one composer session. */
export function useMomentDraftSession({
  session,
  ownerKnown,
  signedIn,
  handingOver,
  onHandedOver,
  busy,
  handoverNotice,
  sessionCurrent,
  draft,
  latestDraft,
  setDraft,
  previewUrls,
  setMessage,
}: MomentDraftSessionOptions): {
  /** Nothing typed or picked now would be kept, so the composer takes nothing. */
  locked: boolean;
  retry: { label: string; run: () => void } | null;
  discardDraft: () => Promise<void>;
  /** Stores a photo that landed with the page no longer on screen. */
  keepLate: (before: MomentDraftV1) => Promise<void>;
} {
  const { ownerKey, notice } = session;
  const [phase, setPhase] = useState<Phase>("restoring");
  // Latched: a later session re-check must not restore over live typing.
  const [begun, setBegun] = useState(ownerKnown);
  if (ownerKnown && !begun) setBegun(true);
  const heldGuest = useRef<MomentDraftV1 | null>(null);
  // The last draft this device is known to hold.
  const keptDraft = useRef<MomentDraftV1 | null>(null);
  // An edit the autosave has not written yet.
  const unsaved = useRef<MomentDraftV1 | null>(null);
  // Arm the identity nudge once per composer visit, the first time a signed-out
  // guest has a Moment draft worth keeping. The server save path requires auth,
  // so a signed-out capture is always a local draft, exactly when "own your
  // memories" is honest. The gate (lib/identityNudge.ts) still self-guards.
  const momentNudgeArmed = useRef(false);
  const locked = phase === "restoring" || (handingOver && phase !== "handoverFailed");

  const show = useCallback((stored: MomentDraftV1 | null, line: string, next: Phase) => {
    const shown = stored ? withPreviewUrls({ ...stored, ownerKey }) : createMomentDraft(ownerKey);
    shown.media.forEach((item) => { if (item.objectUrl) previewUrls.current.add(item.objectUrl); });
    keptDraft.current = shown;
    setDraft(shown);
    setMessage(line);
    setPhase(next);
  }, [ownerKey, previewUrls, setDraft, setMessage]);

  const claimGuest = useCallback(async (guest: MomentDraftV1, current: () => boolean, goneLine: string) => {
    const claim = await claimGuestMomentDraft(ownerKey, guest);
    if (!current()) return;
    if (claim.status === "claimed" || claim.status === "superseded") {
      heldGuest.current = null;
      if (claim.status === "claimed") show(claim.draft, notice || RESTORED_LINE, "ready");
      else show(null, goneLine, "ready");
      return;
    }
    heldGuest.current = guest;
    const owned = claim.status === "occupied" ? claim.draft : null;
    show(owned, owned && !isEmptyMomentDraft(owned) ? CLAIM_WAITING_LINE : CLAIM_FAILED_LINE, "claimHeld");
  }, [notice, ownerKey, show]);

  useEffect(() => {
    if (!begun) return;
    let cancelled = false;
    const current = () => !cancelled && sessionCurrent();
    async function restore() {
      const stored = await loadMomentDraft(ownerKey);
      if (!current()) return;
      const owned = stored && !isUntouchedMomentDraft(stored) ? stored : null;
      if (ownerKey !== MOMENT_GUEST_OWNER) {
        const guest = await loadMomentDraft(MOMENT_GUEST_OWNER);
        if (!current()) return;
        if (guest && !isEmptyMomentDraft(guest)) {
          if (!owned || isEmptyMomentDraft(owned)) {
            await claimGuest(guest, current, notice || MOMENT_DRAFT_KEPT_LINE);
            return;
          }
          heldGuest.current = guest;
          show(owned, CLAIM_WAITING_LINE, "claimHeld");
          return;
        }
      }
      const line = owned && !isEmptyMomentDraft(owned) ? RESTORED_LINE : MOMENT_DRAFT_KEPT_LINE;
      show(owned, notice || line, "ready");
    }
    void restore();
    return () => { cancelled = true; };
  }, [begun, claimGuest, notice, ownerKey, sessionCurrent, show]);

  useEffect(() => {
    if (locked || !sessionCurrent() || isUntouchedMomentDraft(draft)) return;
    if (draft !== keptDraft.current) unsaved.current = draft;
    const timer = window.setTimeout(() => {
      if (!sessionCurrent() || latestDraft.current !== draft) return;
      unsaved.current = null;
      void keepDraft(draft).then((kept) => { if (kept) keptDraft.current = draft; });
      if (!signedIn && !momentNudgeArmed.current && (draft.caption.trim() || draft.media.length)) {
        momentNudgeArmed.current = true;
        recordMomentNudgeTrigger();
      }
      if (typeof BroadcastChannel !== "undefined") {
        const channel = new BroadcastChannel(MOMENT_DRAFT_CHANNEL);
        channel.postMessage({ ownerKey: draft.ownerKey, revision: draft.revision });
        channel.close();
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [draft, latestDraft, locked, sessionCurrent, signedIn]);

  // On a phone Sign in is a page of its own, so leaving must not wait for the
  // autosave. A changed account saves nothing here.
  useEffect(() => () => {
    const work = unsaved.current;
    unsaved.current = null;
    if (!work || !momentSessionCurrent(session)) return;
    void keepDraft(work).then((kept) => { if (kept) keptDraft.current = work; });
  }, [session]);

  // A photo can finish after its page is left or hidden, with no autosave
  // running. It joins the stored draft only while that is the one it was for.
  const keepLate = useCallback(async (before: MomentDraftV1) => {
    const work = latestDraft.current;
    const stored = await loadMomentDraft(ownerKey);
    const same = stored ? stored.id === before.id && stored.revision === before.revision : isUntouchedMomentDraft(before);
    if (same && await keepDraft(work)) keptDraft.current = work;
  }, [latestDraft, ownerKey]);

  useEffect(() => {
    if (!handingOver || phase === "handoverFailed") return;
    if (phase === "restoring") {
      onHandedOver("");
      return;
    }
    if (busy) return;
    let cancelled = false;
    unsaved.current = null;
    // Only new work is written. A sign-in link's own tab may already have
    // claimed the rest, and writing it again would leave a second copy.
    const work = latestDraft.current;
    void (work === keptDraft.current ? Promise.resolve(true) : keepDraft(work)).then((kept) => {
      if (cancelled || !sessionCurrent()) return;
      if (kept) {
        onHandedOver(handoverNotice.current);
        return;
      }
      setPhase("handoverFailed");
      setMessage(HANDOVER_FAILED_LINE);
    });
    return () => { cancelled = true; };
  }, [busy, handingOver, handoverNotice, latestDraft, onHandedOver, phase, sessionCurrent, setMessage]);

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(MOMENT_DRAFT_CHANNEL);
    channel.onmessage = (event: MessageEvent<{ ownerKey?: string; revision?: number }>) => {
      if (event.data.ownerKey === draft.ownerKey && Number(event.data.revision) > draft.revision) {
        setMessage("This Moment changed in another tab. Refresh to load the latest draft.");
      }
    };
    return () => channel.close();
  }, [draft.ownerKey, draft.revision, setMessage]);

  async function bringBack() {
    const guest = heldGuest.current;
    if (!guest) return;
    if (!isEmptyMomentDraft(latestDraft.current)) {
      setMessage(CLAIM_WAITING_LINE);
      return;
    }
    setPhase("restoring");
    // A cleared draft may still have a record from before it was cleared.
    await keepDraft(latestDraft.current);
    if (sessionCurrent()) await claimGuest(guest, sessionCurrent, CLAIM_GONE_LINE);
  }

  const discardDraft = useCallback(async () => {
    // The blank goes first, so a pending autosave cannot write the draft back.
    unsaved.current = null;
    setDraft(createMomentDraft(ownerKey));
    await deleteMomentDraft(ownerKey);
  }, [ownerKey, setDraft]);

  let retry: { label: string; run: () => void } | null = null;
  if (phase === "claimHeld") retry = { label: "Bring it back", run: () => void bringBack() };
  else if (phase === "handoverFailed" && handingOver) retry = { label: "Try again", run: () => setPhase("ready") };

  return { locked, retry, discardDraft, keepLate };
}
