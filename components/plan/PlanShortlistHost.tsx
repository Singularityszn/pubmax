"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import { Button } from "@/components/ui/button";
import Screen from "@/components/ui/screen";
import { trackEvent } from "@/lib/analytics";
import { errorMessageFrom, offlineOrMessage, readApiJson } from "@/lib/apiErrorMessage";
import { formatGbp } from "@/lib/formatGbp";
import { planInviteSharePath } from "@/lib/planCrewInviteUrl";
import { defaultLondonStartInput, londonDateTimeInputToIso } from "@/lib/planIntake";
import { clearPlanCapability, restorePlanCapability, fetchPlanSeat } from "@/lib/planSessionCapability";
import { DEFAULT_PLAN_SHORTLIST_TITLE, type ShortlistView } from "@/lib/planShortlist";
import { whatsappShareHref } from "@/lib/shareArtifacts";
import ActivePlanMarker, { PlanAccountClaim } from "./ActivePlanMarker";
import ShortlistDrinkComparison from "./ShortlistDrinkComparison";
import { ConfirmedShortlist, FixtureKickoff } from "./PlanShortlistCard";

type HostShortlist = { shortlist: ShortlistView; token: string; title?: string; budgetLimitPence: number | null; expired: boolean };

export default function PlanShortlistHost({ planId }: { planId: string }) {
  const { identityResolved, user } = useAuth();
  const [host, setHost] = useState<HostShortlist | null>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [origin, setOrigin] = useState("");
  const version = useRef(0);
  const requestPending = useRef(false);
  const endpoint = `/api/plans/${planId}/shortlist`;

  const load = useCallback((signal?: AbortSignal) => {
    if (!identityResolved || requestPending.current) return;
    const current = ++version.current;
    void restorePlanCapability(planId).then(async () => {
      if (signal?.aborted || version.current !== current) return;
      const response = await fetch(endpoint, { signal });
      const body = await readApiJson(response) as HostShortlist | null;
      if (signal?.aborted || version.current !== current) return;
      if (response.status === 401 || response.status === 403) clearPlanCapability(planId);
      if (!response.ok || !body?.shortlist) throw new Error(errorMessageFrom(body, "Could not load the shortlist."));
      setHost(body);
      setOrigin(window.location.origin);
      setMessage("");
    }).catch((error: unknown) => {
      if (!signal?.aborted && version.current === current) setMessage(offlineOrMessage(error instanceof Error ? error.message : "Could not load the shortlist."));
    });
  }, [endpoint, identityResolved, planId]);

  useEffect(() => {
    const requests = version;
    const controller = new AbortController();
    load(controller.signal);
    return () => {
      controller.abort();
      requests.current++;
    };
  }, [load, user?.id]);

  const path = planInviteSharePath(host?.token);
  const url = origin && path ? new URL(path, origin).href : "";

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      trackEvent("plan_shortlist_shared", { channel: "copy" });
      setMessage("Invite link copied");
    } catch {
      setMessage("Select the invite link to copy it.");
    }
  }

  async function rotate() {
    if (!host || requestPending.current || !window.confirm("Make a new invite link? The old link will stop working.")) return;
    requestPending.current = true;
    version.current++;
    setPending(true);
    try {
      await restorePlanCapability(planId);
      const response = await fetchPlanSeat(`/api/plans/${planId}/invite-rotate`, {
        method: "POST", headers: { "content-type": "application/json" }, body: "{}",
      });
      if (response.status === 401 || response.status === 403) clearPlanCapability(planId);
      const result = await readApiJson(response) as { inviteToken?: string } | null;
      if (!response.ok || !result?.inviteToken) throw new Error(errorMessageFrom(result, "Could not make a new invite link."));
      setHost({ ...host, token: result.inviteToken });
      setMessage("New invite link ready");
    } catch (error) {
      setMessage(offlineOrMessage(error instanceof Error ? error.message : "Could not make a new invite link."));
    } finally {
      requestPending.current = false;
      setPending(false);
    }
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!host || requestPending.current) return;
    const data = new FormData(event.currentTarget);
    const startTime = host.shortlist.fixture?.kickoff ?? londonDateTimeInputToIso(String(data.get("start")), new Date());
    if (!startTime) {
      setMessage("Choose a valid future London time.");
      return;
    }
    requestPending.current = true;
    version.current++;
    setPending(true);
    try {
      await restorePlanCapability(planId);
      const response = await fetch(endpoint, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ venueId: data.get("venueId"), startTime }),
      });
      if (response.status === 401 || response.status === 403) clearPlanCapability(planId);
      const result = await readApiJson(response) as { shortlist?: ShortlistView; changed?: boolean } | null;
      if (!response.ok || !result?.shortlist) throw new Error(errorMessageFrom(result, "Could not confirm the pub and time."));
      setHost({ ...host, shortlist: result.shortlist });
      setMessage("Pub and time confirmed");
      if (result.changed) trackEvent("plan_shortlist_confirmed");
    } catch (error) {
      setMessage(offlineOrMessage(error instanceof Error ? error.message : "Could not confirm the pub and time."));
    } finally {
      requestPending.current = false;
      setPending(false);
    }
  }

  const view = host?.shortlist;
  const expired = host?.expired;
  const fixture = view?.fixture;
  return (
    <Screen className="planShortlistHost" title={host?.title || DEFAULT_PLAN_SHORTLIST_TITLE} lede={fixture ? "Share the shortlist, then choose where to watch." : "Share the shortlist, then confirm the pub and time."}>
      {view?.confirmed
        ? <ActivePlanMarker id={planId} startTime={view.confirmed.startTime} />
        : <PlanAccountClaim id={planId} />}
      <div className="planShortlist">
        {view?.fixture ? <FixtureKickoff fixture={view.fixture} confirmed={Boolean(view.confirmed)} /> : null}
        {view && !expired && url ? (
          <div className="planShortlist__options">
            <div className="planShortlist__actions">
              <Button asChild>
                <a href={whatsappShareHref(url)} target="_blank" rel="noopener noreferrer"
                  onClick={() => trackEvent("plan_shortlist_shared", { channel: "whatsapp" })}>Send on WhatsApp</a>
              </Button>
              <Button type="button" variant="secondary" onClick={() => void copy()}>Copy invite link</Button>
            </div>
            <label>Invite link<input type="url" readOnly value={url} onFocus={(event) => event.currentTarget.select()} /></label>
            <Button type="button" variant="secondary" disabled={pending} onClick={() => void rotate()}>Make new invite link</Button>
          </div>
        ) : null}
        {expired ? <p>This invite link has expired.</p> : null}
        {view?.confirmed ? <ConfirmedShortlist view={view} /> : null}
        {view && !expired ? <ShortlistDrinkComparison options={view.options} /> : null}
        {host?.budgetLimitPence != null ? (
          <p>Whole outing budget per person {formatGbp(host.budgetLimitPence / 100)}. Total cost unchecked.</p>
        ) : null}
        {view && !view.confirmed && !expired ? (view.options.length ? (
          <form onSubmit={confirm} className="planShortlist__fields">
            <Button type="button" variant="secondary" disabled={pending} onClick={() => void load()}>Refresh votes</Button>
            <label>Pub to confirm
              <select name="venueId" required defaultValue="">
                <option value="" disabled>Choose a pub</option>
                {view.options.map((option) => <option key={option.venueId} value={option.venueId}>{option.venueName}</option>)}
              </select>
            </label>
            <ul aria-label="Vote totals">
              {view.options.map((option) => <li key={option.venueId}>{option.venueName} · {view.counts[option.venueId]}</li>)}
            </ul>
            {!fixture ? <label>Meet at (London time)<input name="start" type="datetime-local" defaultValue={defaultLondonStartInput()} required /></label> : null}
            <Button type="submit" disabled={pending}>Confirm pub and time</Button>
          </form>
        ) : <p>No shortlisted pubs still confirm this fixture.</p>) : null}
        <p role="status">{message || (!view ? "Loading shortlist…" : "")}</p>
        {message && !view ? <Button type="button" onClick={() => void load()}>Try again</Button> : null}
      </div>
    </Screen>
  );
}
