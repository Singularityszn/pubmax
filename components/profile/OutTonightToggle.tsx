"use client";

// The You page's "out tonight" toggle. One flip: on or off, with an optional
// area (never a coordinate) - a plain "we're out" check-in (lib/checkIn.ts)
// with no note, visibility 'friends'. Reads bearer-authenticated GET /api/check-ins
// to show the current state, and writes POST/DELETE /api/check-ins to flip
// it - always through the check-in stack on the server (lib/socialFeed.ts for
// reads), never a direct table read. Turning off ends
// every check-in the handle currently has.

import { useEffect, useState } from "react";

import { discardBody } from "@/lib/responseBody";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { trackEvent } from "@/lib/analytics";
import { haptic } from "@/lib/nativeHaptics";
import { tryGetNightArea, type NightAreaSlug } from "@/lib/nightAreas";
import { checkInEnds } from "@/components/profile/useFriendAvailability";
import { FriendAreaOptions } from "@/components/profile/FriendFields";
import OutTonightPlanCta from "@/components/profile/OutTonightPlanCta";
import "./outTonightBeacon.css";
import { useContributionGate, type ContributionActionResult } from "@/components/identity/ContributionGateDialog";
import { readContributionGateStatus } from "@/lib/contributionGateStatus";
import { authedActionFetch, authedFetch } from "@/lib/authedFetch";
import { useSocialFriendsLaunch } from "@/lib/useSocialFriendsLaunch";

type Props = {
  /** The signed-in owner's handle (already known - this only renders on your own profile). */
  handle: string;
};

type State =
  | { kind: "loading" }
  | { kind: "off" }
  | { kind: "on"; areaSlug: NightAreaSlug | null; id: string; ends: number }
  | { kind: "error" };

type CheckInDto = { id: string; areaSlug: NightAreaSlug | null; createdAt: string; expiresAt: string };

function activeCheckIn(row: CheckInDto): State {
  const ends = checkInEnds(row);
  return ends > Date.now() ? { kind: "on", areaSlug: row.areaSlug, id: row.id, ends } : { kind: "off" };
}

export default function OutTonightToggle({ handle }: Props) {
  const socialFriendsLaunchEnabled = useSocialFriendsLaunch();
  const { requestContribution, contributionGateDialog } = useContributionGate();
  const [state, setState] = useState<State>({ kind: "loading" });
  const [areaChoice, setAreaChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [writeError, setWriteError] = useState("");

  useEffect(() => {
    if (!socialFriendsLaunchEnabled || !handle) return;
    const controller = new AbortController();
    (async () => {
      try {
        const res = await authedFetch("/api/check-ins?mine=1", {
          signal: controller.signal,
        }, { requiresIdentity: true });
        if (!res.ok) {
          discardBody(res);
          throw new Error(`check-ins ${res.status}`);
        }
        const body = (await res.json()) as { mine: CheckInDto | null };
        if (body.mine === undefined) throw new Error("Missing owned check-in status.");
        if (controller.signal.aborted) return;
        const active = body.mine;
        if (active) {
          setState(activeCheckIn(active));
        } else {
          setState({ kind: "off" });
        }
      } catch (err) {
        if ((err as { name?: string }).name === "AbortError") return;
        setState({ kind: "error" });
      }
    })();
    return () => controller.abort();
  }, [handle, socialFriendsLaunchEnabled]);

  useEffect(() => {
    if (state.kind !== "on") return;
    const timer = setTimeout(() => setState({ kind: "off" }), state.ends - Date.now());
    return () => clearTimeout(timer);
  }, [state]);

  async function turnOn(): Promise<ContributionActionResult> {
    setBusy(true);
    setWriteError("");
    try {
      const res = await authedActionFetch("/api/check-ins", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ handle, areaSlug: areaChoice || undefined }),
      }, { requiresIdentity: true });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        status?: unknown;
        checkIn?: CheckInDto;
      };
      if (!res.ok) {
        const status = readContributionGateStatus(body?.status);
        if (status) {
          return { status, error: errorMessageFrom(body, "Couldn't save that. Try again.") };
        }
      }
      if (!res.ok || !body.checkIn) throw new Error(errorMessageFrom(body, "Couldn't save that. Try again."));
      trackEvent("out_tonight_beacon_on");
      haptic("selection-kept");
      setState(activeCheckIn(body.checkIn));
    } catch (err) {
      haptic("action-refused");
      setWriteError(err instanceof Error ? err.message : "Couldn't save that. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function turnOff() {
    setBusy(true);
    setWriteError("");
    try {
      const res = await authedActionFetch("/api/check-ins", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ handle }),
      }, { requiresIdentity: true });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(errorMessageFrom(body, "Couldn't save that. Try again."));
      trackEvent("out_tonight_beacon_off");
      haptic("selection-released");
      setState({ kind: "off" });
    } catch (err) {
      haptic("action-refused");
      setWriteError(err instanceof Error ? err.message : "Couldn't save that. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!socialFriendsLaunchEnabled) return null;

  if (state.kind === "loading") {
    return (
      <section className="beaconCard" aria-labelledby="beacon-title" aria-busy="true">
        <p className="beaconKicker" id="beacon-title">Out tonight</p>
        <p className="beaconMuted">Checking whether you&rsquo;re out tonight&hellip;</p>
      </section>
    );
  }

  if (state.kind === "error") {
    return (
      <section className="beaconCard" aria-labelledby="beacon-title">
        <p className="beaconKicker" id="beacon-title">Out tonight</p>
        <p className="beaconMuted">Couldn&rsquo;t load your out tonight status right now.</p>
      </section>
    );
  }

  if (state.kind === "on") {
    const areaName = tryGetNightArea(state.areaSlug)?.name ?? null;
    return (
      <section className="beaconCard" aria-labelledby="beacon-title">
        <p className="beaconKicker" id="beacon-title">Out tonight</p>
        <p className="beaconOnLine">
          {areaName ? `You're out tonight in ${areaName}.` : "You're out tonight."}
        </p>
        <p className="beaconPrivacy">
          Only your friends can see this. It turns off after two hours.
        </p>
        {state.id && <OutTonightPlanCta viewer={handle} checkInId={state.id} />}
        {writeError ? (
          <p className="beaconError" role="alert">{writeError}</p>
        ) : null}
        <button type="button" className="beaconButton beaconButtonOff" disabled={busy} onClick={turnOff}>
          {busy ? "Turning off…" : "Turn off"}
        </button>
      </section>
    );
  }

  return (
    <section className="beaconCard" aria-labelledby="beacon-title">
      {contributionGateDialog}
      <p className="beaconKicker" id="beacon-title">Out tonight</p>
      <label className="beaconField">
        <span className="beaconLabel">
          Area <span className="beaconOptional">(optional)</span>
        </span>
        <select
          className="beaconSelect"
          value={areaChoice}
          onChange={(e) => setAreaChoice(e.target.value)}
        >
          <FriendAreaOptions />
        </select>
      </label>
      <p className="beaconPrivacy">
        Only your friends can see this, never your exact location. It turns off after two hours.
      </p>
      {writeError ? (
        <p className="beaconError" role="alert">{writeError}</p>
      ) : null}
      <button type="button" className="beaconButton" disabled={busy} onClick={() => void requestContribution(turnOn)}>
        {busy ? "Turning on…" : "I'm out tonight"}
      </button>
    </section>
  );
}
