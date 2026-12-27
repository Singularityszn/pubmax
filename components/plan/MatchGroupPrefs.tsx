"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  GROUP_PREF_ATMOSPHERE_CHIPS,
  groupBudgetBands,
  overlapGroupPrefs,
  parseMatePreference,
  type GroupPrefAtmosphereChip,
  type GroupPrefBudgetBand,
  type MatePreference,
} from "@/lib/groupPrefs";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import type { PlanStopDTO } from "@/lib/plan";
import { planCurrency } from "@/lib/planRouteView";
import { discardBody } from "@/lib/responseBody";
import FairMeetingOrigins from "@/components/plan/FairMeetingOrigins";
import { fetchPlanSeat } from "@/lib/planSessionCapability";

type Props = {
  planId: string;
  memberId: string;
  memberToken: string;
  isHost: boolean;
  /** The plan's candidate pubs, for the private fair meeting comparison. */
  candidateStops?: readonly PlanStopDTO[];
};

type DraftPref = {
  budgetBand?: GroupPrefBudgetBand;
  atmosphereChip?: GroupPrefAtmosphereChip;
  zeroProof?: boolean;
  accessibilityRequired?: boolean;
  weatherShelterRequired?: boolean;
};

function operationKey(): string {
  return typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

const NO_STOPS: readonly PlanStopDTO[] = [];

export default function MatchGroupPrefs({ planId, memberId, memberToken, isHost, candidateStops = NO_STOPS }: Props) {
  const [draft, setDraft] = useState<DraftPref>({});
  const [prefsReady, setPrefsReady] = useState(false);
  const [prefs, setPrefs] = useState<MatePreference[]>([]);
  const currency = planCurrency(candidateStops);
  const overlap = overlapGroupPrefs(prefs, currency);
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);
  const [shared, setShared] = useState(false);
  // Only the newest read may paint: a poll that left before a save and lands
  // after it carries the old picks, and the next save would build on them.
  const refreshRequestRef = useRef<{ generation: number; controller: AbortController } | null>(null);
  // A write in flight owns the picks: a poll that starts or lands while it is
  // out would paint the picks from before it.
  const writingRef = useRef(false);

  // Abort the read in flight and retire its generation, so it can never paint.
  const supersedeRefresh = useCallback(() => {
    const generation = (refreshRequestRef.current?.generation ?? 0) + 1;
    refreshRequestRef.current?.controller.abort();
    refreshRequestRef.current = { generation, controller: new AbortController() };
  }, []);

  const refresh = useCallback(async () => {
    if (!memberToken || writingRef.current) return;
    const generation = (refreshRequestRef.current?.generation ?? 0) + 1;
    refreshRequestRef.current?.controller.abort();
    const controller = new AbortController();
    refreshRequestRef.current = { generation, controller };
    try {
      const response = await fetchPlanSeat(`/api/plans/${planId}/group-prefs`, {
        cache: "no-store",
        signal: controller.signal,
      }, { seat: memberToken });
      if (!response.ok) {
        discardBody(response);
        if (!controller.signal.aborted) setPrefsReady(false);
        return;
      }
      const body = await response.json() as { prefs?: MatePreference[] };
      if (controller.signal.aborted || refreshRequestRef.current?.generation !== generation) return;
      if (!Array.isArray(body.prefs) || !body.prefs.every((pref) => parseMatePreference(pref))) {
        setPrefsReady(false);
        return;
      }
      setPrefsReady(true);
      setPrefs(body.prefs);
      const mine = Array.isArray(body.prefs) ? body.prefs.find((pref) => pref.mateId === memberId) : null;
      setShared(Boolean(mine));
    } catch {
      if (!controller.signal.aborted) setPrefsReady(false);
    }
  }, [memberId, memberToken, planId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 0);
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 15_000);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(interval);
      refreshRequestRef.current?.controller.abort();
    };
  }, [refresh]);

  const myPref = prefs.find((pref) => pref.mateId === memberId) ?? null;
  const budgetBand = draft.budgetBand ?? myPref?.budgetBand ?? "";
  const atmosphereChip = draft.atmosphereChip ?? myPref?.atmosphereChips[0] ?? "";
  const zeroProof = draft.zeroProof ?? myPref?.zeroProof ?? false;
  const accessibilityRequired = draft.accessibilityRequired ?? myPref?.accessibilityRequired ?? false;
  const weatherShelterRequired = draft.weatherShelterRequired ?? myPref?.weatherShelterRequired ?? false;

  async function save(next: DraftPref) {
    const nextBudget = next.budgetBand ?? budgetBand;
    const nextAtmosphere = next.atmosphereChip ?? atmosphereChip;
    const nextZeroProof = next.zeroProof ?? zeroProof;
    const nextAccess = next.accessibilityRequired ?? accessibilityRequired;
    const nextWeather = next.weatherShelterRequired ?? weatherShelterRequired;
    setDraft({
      budgetBand: nextBudget || undefined,
      atmosphereChip: nextAtmosphere || undefined,
      zeroProof: nextZeroProof,
      accessibilityRequired: nextAccess,
      weatherShelterRequired: nextWeather,
    });
    if (!nextBudget || !nextAtmosphere) {
      setStatus("Pick a budget and a vibe to save.");
      return;
    }
    setPending(true);
    setStatus("");
    writingRef.current = true;
    supersedeRefresh();
    try {
      const response = await fetchPlanSeat(`/api/plans/${planId}/group-prefs`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${memberToken}`,
          "idempotency-key": operationKey(),
        },
        body: JSON.stringify({
          budgetBand: nextBudget,
          atmosphereChip: nextAtmosphere,
          zeroProof: nextZeroProof,
          accessibilityRequired: nextAccess,
          weatherShelterRequired: nextWeather,
        }),
      });
      const body = await response.json().catch(() => ({})) as {
        pref?: MatePreference;
        error?: unknown;
      };
      if (!response.ok) {
        setStatus(errorMessageFrom(body, "Could not share these picks yet."));
        return;
      }
      const saved = body.pref;
      if (saved) setPrefs((current) => [...current.filter((pref) => pref.mateId !== saved.mateId), saved]);
      setShared(true);
      setDraft({});
      setStatus("Saved and shared with this plan.");
      writingRef.current = false;
      await refresh();
    } catch {
      setStatus("Could not share these picks yet.");
    } finally {
      writingRef.current = false;
      setPending(false);
    }
  }

  async function clearPrefs() {
    setPending(true);
    setStatus("");
    writingRef.current = true;
    supersedeRefresh();
    try {
      const response = await fetchPlanSeat(`/api/plans/${planId}/group-prefs`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${memberToken}` },
      });
      const body = await response.json().catch(() => ({})) as { error?: unknown };
      if (!response.ok) {
        setStatus(errorMessageFrom(body, "Could not clear shared picks."));
        return;
      }
      setPrefs((current) => current.filter((pref) => pref.mateId !== memberId));
      setShared(false);
      setDraft({});
      setStatus("Shared picks cleared.");
      writingRef.current = false;
      await refresh();
    } catch {
      setStatus("Could not clear shared picks.");
    } finally {
      writingRef.current = false;
      setPending(false);
    }
  }

  const summary = overlap.summaryLabels.join(", ");
  const meta = overlap.mateCount > 1
    ? `${overlap.scoreLabel}, ${overlap.softScore}%`
    : overlap.mateCount === 1
      ? "Waiting for another mate to save shared picks."
      : "No shared picks on this plan yet.";
  const mustHaves = overlap.mustHaveLabels.join(", ");

  return (
    <section className="matchGroupPrefs" aria-labelledby="match-group-prefs-title">
      <div className="matchGroupPrefs__heading">
        <div>
          <h4 id="match-group-prefs-title">Match the group</h4>
        </div>
        <span>{shared ? "Shared with this plan" : "Not shared yet"}</span>
      </div>
      <p className="matchGroupPrefs__intro">
        Pick a budget, a vibe and optional needs. Everyone on this plan sees the picks you save.
      </p>

      <div className="matchGroupPrefs__field">
        <strong>Budget</strong>
        <div className="matchGroupPrefs__chips" role="group" aria-label="Budget preference">
          {groupBudgetBands(currency).map((band) => (
            <button
              key={band.id}
              type="button"
              className="matchGroupPrefs__chip"
              aria-pressed={budgetBand === band.id}
              disabled={pending}
              onClick={() => void save({ budgetBand: band.id })}
            >
              {band.label}
            </button>
          ))}
        </div>
      </div>

      <div className="matchGroupPrefs__field">
        <strong>Vibe</strong>
        <div className="matchGroupPrefs__chips" role="group" aria-label="Atmosphere preference">
          {GROUP_PREF_ATMOSPHERE_CHIPS.map((chip) => (
            <button
              key={chip.id}
              type="button"
              className="matchGroupPrefs__chip"
              aria-pressed={atmosphereChip === chip.id}
              disabled={pending}
              onClick={() => void save({ atmosphereChip: chip.id })}
            >
              {chip.label}
            </button>
          ))}
        </div>
      </div>

      <div className="matchGroupPrefs__actions">
        <button
          type="button"
          className="matchGroupPrefs__chip"
          aria-pressed={zeroProof}
          disabled={pending}
          onClick={() => void save({ zeroProof: !zeroProof })}
        >
          Alcohol-free needed
        </button>
        <button
          type="button"
          className="matchGroupPrefs__chip"
          aria-pressed={accessibilityRequired}
          disabled={pending}
          onClick={() => void save({ accessibilityRequired: !accessibilityRequired })}
        >
          Step-free access
        </button>
        <button
          type="button"
          className="matchGroupPrefs__chip"
          aria-pressed={weatherShelterRequired}
          disabled={pending}
          onClick={() => void save({ weatherShelterRequired: !weatherShelterRequired })}
        >
          Covered shelter
        </button>
        <button type="button" className="planCollab__quiet" onClick={() => void clearPrefs()} disabled={pending}>
          Clear my picks
        </button>
      </div>

      {isHost && mustHaves ? (
        <output className="matchGroupPrefs__mustHaves" aria-live="polite">
          Must-haves for this plan: {mustHaves}. Shared with the crew for this night.
        </output>
      ) : null}

      <output className="matchGroupPrefs__summary" aria-live="polite">
        Crew overlap: {summary || "waiting on mate picks"}. {meta}
      </output>
      {status ? <p className="matchGroupPrefs__status" role="status">{status}</p> : null}
      {/* Keyed on the plan and member, so a change of either drops every chosen area. */}
      <FairMeetingOrigins key={`${planId}:${memberId}`} stops={candidateStops} retryPrefs={refresh}
        needs={prefsReady && !pending ? {
          ...overlap.hardConstraints,
          budgetBand: budgetBand === "under6" ? budgetBand : overlap.hardConstraints.budgetBand,
          zeroProofRequired: zeroProof || overlap.hardConstraints.zeroProofRequired,
          accessibilityRequired: accessibilityRequired || overlap.hardConstraints.accessibilityRequired,
          weatherShelterRequired: weatherShelterRequired || overlap.hardConstraints.weatherShelterRequired,
        } : null} />
    </section>
  );
}
