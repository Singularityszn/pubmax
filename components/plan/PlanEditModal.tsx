"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import Image from "next/image";
import { X } from "lucide-react";

import PlanCoverSlot from "@/components/plan/PlanCoverSlot";
import PlanSavedStopEditor from "@/components/plan/PlanSavedStopEditor";
import { usePlanCapability } from "@/components/plan/usePlanInviteRsvpState";
import { categoryLabel, DRINK_CATEGORIES } from "@/lib/drinks";
import type { PendingCoverState } from "@/components/plan/planCoverPreset";
import { savePendingPlanCover } from "@/components/plan/planCoverPreset";
import { londonDateTimeInputFromIso, londonDateTimeInputToIso } from "@/lib/planIntake";
import { cleanNightContext } from "@/lib/nightPlanning";
import type { PlanState, PlanStopDTO } from "@/lib/plan";
import type { DrinkCategory } from "@/lib/drinks";
import { editableStopsFromStored, type EditableStop } from "@/lib/planRouteEditor";
import { planUsesPintPrices } from "@/lib/planGenerationDto";
import { savedPlanDrink } from "@/lib/planStopDrinkPrice";
import { errorMessageFrom, readApiJson } from "@/lib/apiErrorMessage";
import { planEditSaveInFlight, transitionPlanEditSave, type PlanEditSaveEvent, type PlanEditSaveState } from "@/lib/planEditSave";
import { fetchPlanSeat } from "@/lib/planSessionCapability";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import "./planEditModal.css";

type EditDraft = { title: string; startInput: string; note: string; drink: ReturnType<typeof savedPlanDrink> };
const SLOW_SAVE_MS = 30_000;

function sameStops(left: readonly EditableStop[], right: readonly EditableStop[]): boolean {
  return left.length === right.length && left.every((stop, index) => stop.venueId === right[index]?.venueId);
}

function planEditPatchBody(input: {
  routeRevision: number;
  title: string;
  startTime: string;
  note: string;
  stops: readonly EditableStop[];
  originalStops: readonly EditableStop[];
  context?: PlanState["context"];
}): Record<string, unknown> {
  const { context } = input;
  return {
    expectedRouteRevision: input.routeRevision,
    planDetails: {
      title: input.title,
      startTime: input.startTime,
      ...(context ? { note: input.note || null, drinkCategory: context.drinkCategory } : {}),
    },
    ...(sameStops(input.stops, input.originalStops) ? {} : {
      stops: input.stops.map(({ venueId, venueName, selectedDrinkPriceEvidence }) => ({
        venueId,
        venueName,
        ...(selectedDrinkPriceEvidence ? { selectedDrinkPriceEvidence } : {}),
      })),
    }),
    ...(context ? { context } : {}),
  };
}

function sendPlanEditPatch(
  planId: string,
  memberToken: string,
  input: Parameters<typeof planEditPatchBody>[0],
  request: (input: string, init?: RequestInit) => Promise<Response> = fetchPlanSeat,
): Promise<Response> {
  return request(`/api/plans/${planId}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", authorization: `Bearer ${memberToken}` },
    body: JSON.stringify(planEditPatchBody(input)),
  });
}

function isPlanState(value: unknown): value is PlanState {
  if (!value || typeof value !== "object") return false;
  const row = value as { plan?: unknown; stops?: unknown };
  return Boolean(row.plan && typeof row.plan === "object" && Array.isArray(row.stops));
}

function draftFromState(state: PlanState): EditDraft {
  return {
    title: state.plan.title,
    startInput: londonDateTimeInputFromIso(state.plan.startTime) ?? "",
    note: state.plan.note ?? "",
    drink: savedPlanDrink(state),
  };
}

export default function PlanEditModal({ planId, inviteToken, lockedFirstVenueId, onSaved }: {
  planId: string;
  inviteToken?: string;
  lockedFirstVenueId?: string | null;
  onSaved?: (state: PlanState) => void;
}) {
  const { memberToken, isHost } = usePlanCapability(planId);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saveLifecycle, setSaveLifecycle] = useState<PlanEditSaveState>({ phase: "idle" });
  const saving = planEditSaveInFlight(saveLifecycle);
  const slowSave = saveLifecycle.phase === "slow";
  const saved = saveLifecycle.phase === "saved";
  const [state, setState] = useState<PlanState | null>(null);
  const [stops, setStops] = useState<EditableStop[]>([]);
  const [draft, setDraft] = useState<EditDraft | null>(null);
  const [coverSlotKey, setCoverSlotKey] = useState(0);
  const [currentInviteToken, setCurrentInviteToken] = useState(inviteToken ?? "");
  const [currentCoverUrl, setCurrentCoverUrl] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const coverRef = useRef<PendingCoverState>({ cover: null, retryPlanId: null });
  const saveLifecycleRef = useRef(saveLifecycle);
  const attemptRef = useRef(0);
  const parentRefreshRef = useRef(0);
  const mountedRef = useRef(false);
  const ownerRef = useRef({ planId, memberToken, isHost, onSaved });
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const dispatchSave = useCallback((event: PlanEditSaveEvent) => {
    const next = transitionPlanEditSave(saveLifecycleRef.current, event);
    if (next === saveLifecycleRef.current) return;
    saveLifecycleRef.current = next;
    if (mountedRef.current) setSaveLifecycle(next);
  }, []);

  useLayoutEffect(() => {
    if (ownerRef.current.planId !== planId || ownerRef.current.memberToken !== memberToken || ownerRef.current.isHost !== isHost) {
      attemptRef.current++;
      coverRef.current = { cover: null, retryPlanId: null };
      setOpen(false);
      setDraft(null);
    }
    ownerRef.current = { planId, memberToken, isHost, onSaved };
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, [planId, memberToken, isHost, onSaved]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    if (saveLifecycle.phase !== "saving") return;
    const timeout = setTimeout(() => dispatchSave({ type: "slow", scope: saveLifecycle.scope }), SLOW_SAVE_MS);
    return () => clearTimeout(timeout);
  }, [saveLifecycle, dispatchSave]);

  async function openEditor() {
    if (!memberToken || !isHost || planEditSaveInFlight(saveLifecycleRef.current)) return;
    const attempt = ++attemptRef.current;
    coverRef.current = { cover: null, retryPlanId: null };
    setCoverSlotKey((key) => key + 1);
    setOpen(true);
    dispatchSave({ type: "reset" });
    setLoading(true);
    setNotice("");
    try {
      const response = await fetchPlanSeat(`/api/plans/${planId}`, {
        cache: "no-store",
        headers: { authorization: `Bearer ${memberToken}` },
      });
      if (!response.ok) {
        throw new Error(errorMessageFrom(await readApiJson(response), "Could not load the latest crawl."));
      }
      const body = await response.json() as { inviteToken?: unknown };
      if (!isPlanState(body)) throw new Error("Could not read the crawl details.");
      const coverResponse = await fetchPlanSeat(`/api/plans/${planId}/cover?meta=1`, {
        cache: "no-store",
        headers: { authorization: `Bearer ${memberToken}` },
      });
      const cover = coverResponse.ok ? await coverResponse.json().catch(() => null) as { available?: unknown; coverId?: unknown } | null : null;
      if (attempt !== attemptRef.current) return;
      setState(body);
      setStops(editableStopsFromStored(body.stops));
      setDraft(draftFromState(body));
      if (typeof body.inviteToken === "string") setCurrentInviteToken(body.inviteToken);
      setCurrentCoverUrl(cover?.available === true && typeof cover.coverId === "string"
        ? `/api/plans/${planId}/cover?v=${encodeURIComponent(cover.coverId)}`
        : null);
    } catch (error) {
      if (attempt === attemptRef.current) setNotice(error instanceof Error ? error.message : "Could not load the latest crawl.");
    } finally {
      if (attempt === attemptRef.current) setLoading(false);
    }
  }

  function closeEditor() {
    if (planEditSaveInFlight(saveLifecycleRef.current) && saveLifecycleRef.current.phase !== "slow") return;
    attemptRef.current++;
    coverRef.current = { cover: null, retryPlanId: null };
    dialogRef.current?.close();
    setOpen(false);
    triggerRef.current?.focus();
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!memberToken || !isHost || !state || !draft || planEditSaveInFlight(saveLifecycleRef.current)) return;
    const startTime = londonDateTimeInputToIso(draft.startInput);
    if (!startTime) {
      setNotice("Choose a valid London date and time.");
      return;
    }
    const attempt = attemptRef.current;
    const pendingCover = { current: { ...coverRef.current } };
    const stillOwner = () => mountedRef.current && ownerRef.current.planId === planId
      && ownerRef.current.memberToken === memberToken && ownerRef.current.isHost;
    const currentAttempt = () => attempt === attemptRef.current && stillOwner();
    const scope = { planId, memberToken, attempt };
    dispatchSave({ type: "start", scope });
    setNotice("Saving crawl changes…");
    try {
      const base = cleanNightContext(state.context);
      const context = base ? { ...base, ...draft.drink } : null;
      const response = await sendPlanEditPatch(planId, memberToken, {
          routeRevision: Number(state.plan.routeRevision ?? 1),
          title: draft.title,
          startTime,
          note: draft.note,
          stops,
          originalStops: editableStopsFromStored(state.stops),
          context,
      });
      const body = await readApiJson(response);
      if (!response.ok) {
        if (currentAttempt()) setNotice(errorMessageFrom(body, "Could not save the crawl. Try again."));
        return;
      }
      const nextState: PlanState = isPlanState(body) ? body : {
        ...state,
        plan: { ...state.plan, title: draft.title, startTime, note: draft.note || null, drinkCategory: draft.drink.drinkCategory },
        context: context ?? state.context,
        stops: stops as PlanStopDTO[],
      };
      if (currentAttempt()) {
        setState(nextState);
        setStops(editableStopsFromStored(nextState.stops));
        setDraft(draftFromState(nextState));
        parentRefreshRef.current++;
        ownerRef.current.onSaved?.(nextState);
      } else {
        if (stillOwner() && ownerRef.current.onSaved) {
          const refresh = ++parentRefreshRef.current;
          void fetchPlanSeat(`/api/plans/${planId}`, {
            cache: "no-store", headers: { authorization: `Bearer ${memberToken}` },
          }).then(async (response) => {
            const canonical = await readApiJson(response);
            if (response.ok && isPlanState(canonical) && stillOwner() && refresh === parentRefreshRef.current) {
              ownerRef.current.onSaved?.(canonical);
            }
          }).catch(() => undefined);
        }
      }
      if (pendingCover.current.cover && stillOwner()) {
        try {
          await savePendingPlanCover(planId, pendingCover);
          if (currentAttempt()) coverRef.current = pendingCover.current;
        } catch {
          if (currentAttempt()) setNotice("Crawl details were saved, but the cover could not be saved. Try again.");
          return;
        }
      }
      if (currentAttempt()) {
        setNotice("Crawl changes saved. Your invite link is unchanged.");
        dispatchSave({ type: "succeeded", scope });
      }
    } catch (error) {
      if (currentAttempt()) setNotice(error instanceof Error ? error.message : "Could not save the crawl. Try again.");
    } finally {
      dispatchSave({ type: "settled", scope });
    }
  }

  const editingDisabled = saving || saved;
  const closeDisabled = saving && !slowSave;

  if (!isHost) return null;
  return (
    <>
      <Button ref={triggerRef} type="button" variant="secondary" shape="pill" disabled={saving} onClick={() => void openEditor()}>Edit crawl</Button>
      {!open && saving ? <p role="status" className="planEditModal__notice">Your crawl is still saving. You can edit again when it finishes.</p> : null}
      <dialog
        ref={dialogRef}
        aria-labelledby="plan-edit-title"
        className="planEditModal"
        onCancel={(event) => { event.preventDefault(); closeEditor(); }}
        onClick={(event) => { if (event.target === event.currentTarget) closeEditor(); }}
        onClose={() => { setOpen(false); triggerRef.current?.focus(); }}
      >
        <form className="planEditModal__form" onSubmit={save}>
            <header className="planEditModal__header">
              <div><p className="planEditModal__eyebrow">Published crawl</p><h2 id="plan-edit-title">Edit crawl</h2></div>
              <IconButton type="button" aria-label="Close edit crawl" disabled={closeDisabled} onClick={closeEditor}><X size={20} aria-hidden="true" /></IconButton>
            </header>
            {loading ? <p>Loading the latest crawl…</p> : draft && state ? <>
              <label className="planEditModal__field">Crawl name
                <input disabled={editingDisabled} maxLength={80} required value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
              </label>
              <label className="planEditModal__field">Start time (London)
                <input disabled={editingDisabled} type="datetime-local" required value={draft.startInput} onChange={(event) => setDraft({ ...draft, startInput: event.target.value })} />
              </label>
              {cleanNightContext(state.context) ? <label className="planEditModal__field">Note for the crew
                <textarea disabled={editingDisabled} maxLength={500} value={draft.note} onChange={(event) => setDraft({ ...draft, note: event.target.value })} />
              </label> : null}
              <PlanSavedStopEditor stops={stops} lockedFirstVenueId={lockedFirstVenueId} allowPintPrices={planUsesPintPrices(draft.drink)} disabled={editingDisabled} onChange={(next) => setStops(next)} />
              {cleanNightContext(state.context) ? <label className="planEditModal__field">Drink preference
                <select disabled={editingDisabled} value={draft.drink.drinkCategory ?? (draft.drink.zeroProof ? "alcohol-free" : "")} onChange={(event) => {
                  const choice = event.target.value as DrinkCategory | "";
                  const zeroProof = choice === "alcohol-free";
                  setDraft({ ...draft, drink: { drinkCategory: zeroProof ? null : choice || null, zeroProof } });
                }}>
                  <option value="">Any drink</option>
                  {DRINK_CATEGORIES.map((category) => <option key={category} value={category}>{categoryLabel(category)}</option>)}
                </select>
              </label> : null}
              {currentCoverUrl ? <Image className="planEditModal__currentCover" src={currentCoverUrl} alt="Current crawl cover" width={640} height={280} unoptimized /> : null}
              <PlanCoverSlot key={coverSlotKey} disabled={editingDisabled} onPendingCover={(cover) => { if (!planEditSaveInFlight(saveLifecycleRef.current)) coverRef.current.cover = cover; }} />
              {currentInviteToken ? <a className="planEditModal__invite" href={saving ? undefined : `/invite/${currentInviteToken}`} aria-disabled={saving || undefined} tabIndex={saving ? -1 : undefined}>Your current invite link stays live</a> : null}
            </> : <p>Could not load the crawl. Close this window and try again.</p>}
            {notice ? <p role="status" className="planEditModal__notice">{slowSave ? "This save is taking longer than usual. You can close this window. Editing will return when the save finishes." : notice}</p> : null}
            <footer className="planEditModal__actions">
              <Button type="button" variant="secondary" shape="pill" onClick={closeEditor} disabled={closeDisabled}>{slowSave ? "Close" : saved ? "Done" : "Cancel"}</Button>
              {saved ? null : <Button type="submit" shape="pill" disabled={loading || saving || !draft}>{saving ? "Saving…" : "Save changes"}</Button>}
            </footer>
          </form>
      </dialog>
    </>
  );
}
