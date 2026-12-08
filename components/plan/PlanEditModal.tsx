"use client";

import { useRef, useState } from "react";
import Image from "next/image";

import PlanCoverSlot from "@/components/plan/PlanCoverSlot";
import PlanSavedStopEditor from "@/components/plan/PlanSavedStopEditor";
import { usePlanCapability } from "@/components/plan/usePlanInviteRsvpState";
import { DRINK_CATEGORIES } from "@/lib/drinks";
import type { PendingCoverState } from "@/components/plan/planCoverPreset";
import { savePendingPlanCover } from "@/components/plan/planCoverPreset";
import { londonDateTimeInputFromIso, londonDateTimeInputToIso } from "@/lib/planIntake";
import type { PlanState, PlanStopDTO } from "@/lib/plan";
import type { DrinkCategory } from "@/lib/drinks";
import type { EditableStop } from "@/lib/planRouteEditor";
import { planUsesPintPrices } from "@/lib/planGenerationDto";
import { discardBody } from "@/lib/responseBody";
import "./planEditModal.css";

type EditDraft = { title: string; startInput: string; note: string; drinkCategory: DrinkCategory | "" };

function stopDrafts(value: unknown): EditableStop[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry, index) => {
    if (!entry || typeof entry !== "object") return [];
    const stop = entry as Record<string, unknown>;
    return typeof stop.venueId === "string" && typeof stop.venueName === "string"
      ? [{ venueId: stop.venueId, venueName: stop.venueName, position: index }]
      : [];
  });
}

function sameStops(left: readonly EditableStop[], right: readonly EditableStop[]): boolean {
  return left.length === right.length && left.every((stop, index) => stop.venueId === right[index]?.venueId);
}

export function planEditPatchBody(input: {
  routeRevision: number;
  title: string;
  startTime: string;
  note: string;
  stops: readonly EditableStop[];
  originalStops: readonly EditableStop[];
  inviteToken: string;
  context?: PlanState["context"];
  drinkCategory?: DrinkCategory | "" | null;
}): Record<string, unknown> {
  const context = input.context
    ? { ...input.context, drinkCategory: input.drinkCategory || null }
    : undefined;
  return {
    expectedRouteRevision: input.routeRevision,
    planDetails: { title: input.title, startTime: input.startTime, note: input.note || null, drinkCategory: input.drinkCategory || null },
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

export function sendPlanEditPatch(
  planId: string,
  memberToken: string,
  input: Parameters<typeof planEditPatchBody>[0],
  request: typeof fetch = fetch,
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
    drinkCategory: state.context?.drinkCategory ?? state.plan.drinkCategory ?? "",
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
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [state, setState] = useState<PlanState | null>(null);
  const [stops, setStops] = useState<EditableStop[]>([]);
  const [draft, setDraft] = useState<EditDraft | null>(null);
  const [currentInviteToken, setCurrentInviteToken] = useState(inviteToken ?? "");
  const [currentCoverUrl, setCurrentCoverUrl] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const coverRef = useRef<PendingCoverState>({ cover: null, retryPlanId: null });

  async function openEditor() {
    if (!memberToken || !isHost) return;
    setOpen(true);
    setSaved(false);
    const controller = new AbortController();
    setLoading(true);
    setNotice("");
    try {
      const response = await fetch(`/api/plans/${planId}`, {
      cache: "no-store",
      headers: { authorization: `Bearer ${memberToken}` },
      signal: controller.signal,
      });
      if (!response.ok) {
        discardBody(response);
        throw new Error("Could not load the latest crawl.");
      }
      const body = await response.json() as { inviteToken?: unknown };
      if (!isPlanState(body)) throw new Error("Could not read the crawl details.");
      const coverResponse = await fetch(`/api/plans/${planId}/cover?meta=1`, {
        cache: "no-store",
        headers: { authorization: `Bearer ${memberToken}` },
      });
      const cover = coverResponse.ok ? await coverResponse.json().catch(() => null) as { available?: unknown; coverId?: unknown } | null : null;
      setState(body);
      setStops(stopDrafts(body.stops));
      setDraft(draftFromState(body));
      if (typeof body.inviteToken === "string") setCurrentInviteToken(body.inviteToken);
      setCurrentCoverUrl(cover?.available === true && typeof cover.coverId === "string"
        ? `/api/plans/${planId}/cover?v=${encodeURIComponent(cover.coverId)}`
        : null);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not load the latest crawl.");
    } finally {
      controller.abort();
      setLoading(false);
    }
  }

  function closeEditor() {
    setOpen(false);
    if (saved) window.location.reload();
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!memberToken || !isHost || !state || !draft || saving) return;
    const startTime = londonDateTimeInputToIso(draft.startInput);
    if (!startTime) {
      setNotice("Choose a valid London date and time.");
      return;
    }
    setSaving(true);
    setNotice("Saving crawl changes…");
    try {
      const response = await sendPlanEditPatch(planId, memberToken, {
          routeRevision: Number(state.plan.routeRevision ?? 1),
          title: draft.title,
          startTime,
          note: draft.note,
          stops,
          originalStops: stopDrafts(state.stops),
          inviteToken: currentInviteToken,
          context: state.context,
          drinkCategory: draft.drinkCategory,
      });
      const body = await response.json().catch(() => null) as { code?: unknown } | PlanState | null;
      if (response.status === 409) {
        setNotice("Someone updated the route. Refresh to edit the latest stops.");
        return;
      }
      if (!response.ok) {
        setNotice("Could not save the crawl. Try again.");
        return;
      }
      const nextState: PlanState = isPlanState(body) ? body : {
        ...state,
        plan: { ...state.plan, title: draft.title, startTime, note: draft.note || null, drinkCategory: draft.drinkCategory || null },
        stops: stops as PlanStopDTO[],
      };
      setState(nextState);
      setStops(stopDrafts(nextState.stops));
      setDraft(draftFromState(nextState));
      onSaved?.(nextState);
      if (coverRef.current.cover) {
        try {
          await savePendingPlanCover(planId, coverRef);
        } catch {
          setNotice("Crawl details were saved, but the cover could not be saved. Try again.");
          return;
        }
      }
      setNotice("Crawl changes saved. Your invite link is unchanged.");
      setSaved(true);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not save the crawl. Try again.");
    } finally {
      setSaving(false);
    }
  }

  if (!isHost) return null;
  return (
    <>
      <button type="button" className="planEditModal__trigger" onClick={() => void openEditor()}>Edit crawl</button>
      {open ? (
        <dialog open aria-modal="true" aria-labelledby="plan-edit-title" className="planEditModal">
          <form className="planEditModal__form" onSubmit={save}>
            <header className="planEditModal__header">
              <div><p className="planEditModal__eyebrow">Published crawl</p><h2 id="plan-edit-title">Edit crawl</h2></div>
              <button type="button" className="planEditModal__close" aria-label="Close edit crawl" onClick={closeEditor}>×</button>
            </header>
            {loading ? <p>Loading the latest crawl…</p> : draft && state ? <>
              <label className="planEditModal__field">Crawl name
                <input maxLength={80} required value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
              </label>
              <label className="planEditModal__field">Start time (London)
                <input type="datetime-local" required value={draft.startInput} onChange={(event) => setDraft({ ...draft, startInput: event.target.value })} />
              </label>
              <label className="planEditModal__field">Note for the crew
                <textarea maxLength={500} value={draft.note} onChange={(event) => setDraft({ ...draft, note: event.target.value })} />
              </label>
              <PlanSavedStopEditor stops={stops} lockedFirstVenueId={lockedFirstVenueId} allowPintPrices={planUsesPintPrices({ drinkCategory: state.context?.drinkCategory ?? state.plan.drinkCategory ?? null, zeroProof: state.context?.zeroProof ?? false })} disabled={saving} onChange={(next) => setStops(next)} />
              <label className="planEditModal__field">Drink preference
                <select value={draft.drinkCategory} onChange={(event) => setDraft({ ...draft, drinkCategory: event.target.value as EditDraft["drinkCategory"] })}>
                  <option value="">Any drink</option>
                  {DRINK_CATEGORIES.map((category) => <option key={category} value={category}>{category.replaceAll("-", " ")}</option>)}
                </select>
              </label>
              {currentCoverUrl ? <Image className="planEditModal__currentCover" src={currentCoverUrl} alt="Current crawl cover" width={640} height={280} unoptimized /> : null}
              <PlanCoverSlot onPendingCover={(cover) => { coverRef.current.cover = cover; }} />
              {currentInviteToken ? <a className="planEditModal__invite" href={`/invite/${currentInviteToken}`}>Your current invite link stays live</a> : null}
            </> : <p>Could not load the crawl. Close this window and try again.</p>}
            {notice ? <p role="status" className="planEditModal__notice">{notice}</p> : null}
            <footer className="planEditModal__actions">
              <button type="button" onClick={closeEditor} disabled={saving}>{saved ? "Done" : "Cancel"}</button>
              {saved ? null : <button type="submit" disabled={loading || saving || !draft}>{saving ? "Saving…" : "Save changes"}</button>}
            </footer>
          </form>
        </dialog>
      ) : null}
    </>
  );
}
