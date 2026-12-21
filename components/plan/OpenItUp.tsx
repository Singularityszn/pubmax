"use client";

import { useEffect, useId, useState, useSyncExternalStore, type FormEvent } from "react";

import Link from "next/link";
import { useOpenToNewPeople } from "@/components/profile/useOpenToNewPeople";
import OpenCrawlTagPicker from "@/components/social/OpenCrawlTagPicker";
import type { OpenCrawlTag } from "@/lib/openCrawlTags";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { usePlanActionAccount } from "@/components/plan/usePlanActionAccount";
import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import { authedActionFetch } from "@/lib/authedFetch";
import { trackHostLoopStep } from "@/lib/hostLoopAnalytics";
import {
  OPEN_CRAWL_CAPACITY_DEFAULT,
  OPEN_CRAWL_CAPACITY_MAX,
  OPEN_CRAWL_CAPACITY_MIN,
  OPEN_CRAWL_DESCRIPTION_MAX,
  OPEN_CRAWL_MOVE_NOTE,
  defaultMeetingVenueId,
  validateOpenCrawlInput,
} from "@/lib/openCrawl";
import type { PlanState } from "@/lib/plan";
import {
  clearPlanCapability,
  parsePlanCapabilitySnapshot,
  planCapabilityEvent,
  readPlanCapabilitySnapshot,
  restorePlanCapability,
} from "@/lib/planSessionCapability";
import { crewIdempotencyKey, crewPath, parseCrewMutation } from "@/lib/socialCrewsUi";

import "./openItUp.css";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import "@/components/profile/openToNewPeoplePref.css";

// E1 "OPEN IT UP" (launch review 4.5). On a locked plan the host sees one
// button. It asks three things (how many, where to meet, one line) and turns
// the plan into an Open Crew that carries it. Strangers find it on /crawls and
// on Tonight, ask to join, and the host says yes or no on the crew page.
//
// Only the host sees it. An account is required when publishing the open crew.

const OPENABLE = new Set(["draft", "ready"]);

function useHostSeat(planId: string): { token: string; isHost: boolean } {
  const event = planCapabilityEvent(planId);
  const snapshot = useSyncExternalStore(
    (onChange) => {
      window.addEventListener(event, onChange);
      return () => window.removeEventListener(event, onChange);
    },
    () => readPlanCapabilitySnapshot(planId),
    () => "|0|",
  );
  const { token, role } = parsePlanCapabilitySnapshot(snapshot);
  useEffect(() => {
    if (token) return;
    void restorePlanCapability(planId).catch(() => undefined);
  }, [planId, token]);
  return { token, isHost: Boolean(token && role === "host") };
}

export default function OpenItUp({ planId, state }: { planId: string; state: PlanState }) {
  const requireAccount = usePlanActionAccount();
  const viewer = useViewerSession();
  const { token, isHost } = useHostSeat(planId);
  const stops = state.stops.slice().sort((left, right) => left.position - right.position);
  const meetable = stops.filter((stop) => !isVerifiedClosedVenue(stop.venueId));
  const [open, setOpen] = useState(false);
  const [capacity, setCapacity] = useState(String(OPEN_CRAWL_CAPACITY_DEFAULT));
  const [meetingVenueId, setMeetingVenueId] = useState(() => defaultMeetingVenueId(meetable) ?? "");
  const [tags, setTags] = useState<OpenCrawlTag[]>([]);
  const [newFacesWelcome, setNewFacesWelcome] = useState(false);
  const [description, setDescription] = useState("");
  const [problem, setProblem] = useState("");
  const [working, setWorking] = useState(false);
  const ids = useId();
  const openToNewPeople = useOpenToNewPeople(open && isHost);

  const status = state.plan.status ?? "draft";
  if (!isHost || !OPENABLE.has(status) || meetable.length === 0 || viewer.unresolved) return null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (working) return;
    const checked = validateOpenCrawlInput(
      { capacity: Number(capacity), meetingVenueId, description, tags, newFacesWelcome: openToNewPeople && newFacesWelcome },
      stops,
    );
    if (!checked.ok) {
      setProblem(checked.line);
      return;
    }
    if (!requireAccount()) return;
    setProblem("");
    setWorking(true);
    try {
      const response = await authedActionFetch(`/api/plans/${planId}/open-crew`, {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "content-type": "application/json",
          "idempotency-key": crewIdempotencyKey("open-crawl"),
        },
        body: JSON.stringify({ memberToken: token, ...checked.value }),
      }, { requiresIdentity: true });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        setProblem(errorMessageFrom(body, "Couldn't open this plan up."));
        return;
      }
      const outcome = parseCrewMutation(await response.json().catch(() => null));
      if (!outcome?.crewId) {
        setProblem("Couldn't open this plan up.");
        return;
      }
      trackHostLoopStep("open", outcome);
      // The crew now holds the plan.
      clearPlanCapability(planId);
      window.location.assign(crewPath(outcome.crewId));
    } catch {
      setProblem(offlineOrMessage("Couldn't open this plan up."));
    } finally {
      setWorking(false);
    }
  }

  if (!open) {
    return (
      <div className="openItUp" data-testid="open-it-up">
        <button type="button" className="openItUp__door" onClick={() => setOpen(true)}>
          Open it up
        </button>
      </div>
    );
  }

  return (
    <form className="openItUp openItUp--form" onSubmit={(event) => void submit(event)} data-testid="open-it-up-form">
      <p className="openItUp__note">{OPEN_CRAWL_MOVE_NOTE}</p>
      <label className="openItUp__field" htmlFor={`${ids}-capacity`}>
        <span>How many, you included</span>
        <input
          id={`${ids}-capacity`}
          type="number"
          inputMode="numeric"
          min={OPEN_CRAWL_CAPACITY_MIN}
          max={OPEN_CRAWL_CAPACITY_MAX}
          value={capacity}
          onChange={(event) => setCapacity(event.target.value)}
        />
      </label>
      <label className="openItUp__field" htmlFor={`${ids}-meet`}>
        <span>Meet at</span>
        <select id={`${ids}-meet`} value={meetingVenueId} onChange={(event) => setMeetingVenueId(event.target.value)}>
          {meetable.map((stop) => (
            <option key={stop.venueId} value={stop.venueId}>{stop.venueName}</option>
          ))}
        </select>
      </label>
      <label className="openItUp__field" htmlFor={`${ids}-line`}>
        <span>One line about the night</span>
        <input
          id={`${ids}-line`}
          type="text"
          maxLength={OPEN_CRAWL_DESCRIPTION_MAX}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          placeholder="Old boozers round Holborn, a pint at each, home by midnight."
        />
        <small className="openItUp__count">{description.length} of {OPEN_CRAWL_DESCRIPTION_MAX}</small>
      </label>
      <OpenCrawlTagPicker value={tags} onChange={setTags} disabled={working} />
      <button type="button" className="openToNewPeoplePref__switch" role="switch" aria-label="New faces welcome" aria-checked={openToNewPeople && newFacesWelcome} disabled={working || !openToNewPeople} onClick={() => setNewFacesWelcome(value => !value)}>
        <span>New faces welcome</span>
        <span className="openToNewPeoplePref__state" data-on={openToNewPeople && newFacesWelcome ? "" : undefined}>{openToNewPeople && newFacesWelcome ? "On" : "Off"}</span>
      </button>
      {!openToNewPeople ? <p className="openItUp__note openItUp__line"><Link href="/u/you#open-to-new-people">Open Account settings</Link> to turn on Open to new people before welcoming new faces.</p> : null}
      <p className="openItUp__note">People who choose to meet new people can see this label. You still approve each request.</p>
      {problem ? <p className="openItUp__problem" role="alert">{problem}</p> : null}
      <div className="openItUp__actions">
        <button type="submit" className="openItUp__door" disabled={working}>
          {working ? "Opening it up…" : "Open it up"}
        </button>
        <button type="button" className="openItUp__quiet" disabled={working} onClick={() => setOpen(false)}>
          Not now
        </button>
      </div>
    </form>
  );
}
