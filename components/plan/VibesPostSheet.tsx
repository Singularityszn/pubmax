"use client";

import Link from "next/link";
import { ICON_SIZE } from "@/lib/iconScale";
import { Beer, CalendarDays, Eye, Globe2, UsersRound } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { useAuth } from "@/components/auth/authContext";
import { usePlanActionAccount } from "@/components/plan/usePlanActionAccount";
import { NightFaces, NightNote, NightSheet, NightSummary } from "@/components/plan/nightScreen";
import { useOpenToNewPeople } from "@/components/profile/useOpenToNewPeople";
import OpenCrawlTagPicker from "@/components/social/OpenCrawlTagPicker";
import { Button } from "@/components/ui/button";
import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import { authedActionFetch } from "@/lib/authedFetch";
import { trackHostLoopStep } from "@/lib/hostLoopAnalytics";
import { OPEN_CRAWL_DESCRIPTION_MAX, openCrawlJoinWindow, validateOpenCrawlInput } from "@/lib/openCrawl";
import { formatOpenCrawlShareSpendBand } from "@/lib/openCrawlShareCard";
import { openCrawlSpendBand } from "@/lib/openCrawlSpendBand";
import type { OpenCrawlTag } from "@/lib/openCrawlTags";
import type { PlanState } from "@/lib/plan";
import { clearPlanCapability, parsePlanCapabilitySnapshot, readPlanCapabilitySnapshot } from "@/lib/planSessionCapability";
import { nightWhen } from "@/lib/repeatNight";
import { discardBody } from "@/lib/responseBody";
import { crewIdempotencyKey, crewPath, parseCrewMutation } from "@/lib/socialCrewsUi";
import { hostTeamLabel, meetableStops, placesCount } from "@/lib/sparePlaces";
import { venueListedPint } from "@/lib/venueListedPint";

import "@/components/profile/openToNewPeoplePref.css";

const FAILED = "Couldn’t post your places. Try again.";

/** What strangers will read, before anybody can read it. Nothing is public until the host posts. */
export default function VibesPostSheet({ state, places, quiz, onClose }: {
  state: PlanState; places: number; quiz: boolean; onClose: () => void;
}) {
  const { handle } = useAuth();
  const requireAccount = usePlanActionAccount();
  const openToNewPeople = useOpenToNewPeople(true);
  const { plan, stops, crew } = state;
  const meetable = meetableStops(state);
  const [meetingVenueId, setMeetingVenueId] = useState(meetable[0]!.venueId);
  const [message, setMessage] = useState("");
  const [tags, setTags] = useState<OpenCrawlTag[]>([]);
  const [newFaces, setNewFaces] = useState(false);
  const [problem, setProblem] = useState("");
  const [wrong, setWrong] = useState("");
  const [busy, setBusy] = useState(false);
  const [now] = useState(() => Date.now());
  const messageId = useId();
  const request = useRef({ key: "", body: "" });
  const price = usePintPrice(stops.map((stop) => stop.venueId));
  const later = Date.parse(plan.startTime) >= Date.parse(openCrawlJoinWindow(now).until);
  const welcome = openToNewPeople && newFaces;

  async function post() {
    if (busy) return;
    const checked = validateOpenCrawlInput(
      { capacity: crew.length + places, meetingVenueId, description: message, tags, newFacesWelcome: welcome }, stops,
    );
    if (!checked.ok) {
      if (checked.field !== "description") setProblem(checked.line);
      else {
        setWrong(checked.line);
        document.getElementById(messageId)?.focus();
      }
      return;
    }
    if (!requireAccount()) return;
    setProblem("");
    setBusy(true);
    try {
      const { token } = parsePlanCapabilitySnapshot(readPlanCapabilitySnapshot(plan.id));
      const sent = JSON.stringify({ memberToken: token, ...checked.value });
      // The same post keeps its key, so an answer that never arrived cannot make two teams.
      if (request.current.body !== sent) request.current = { key: crewIdempotencyKey("open-crawl"), body: sent };
      const response = await authedActionFetch(`/api/plans/${plan.id}/open-crew`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", "idempotency-key": request.current.key },
        body: sent,
      }, { requiresIdentity: true });
      const body: unknown = await response.json().catch(() => null);
      const outcome = response.ok ? parseCrewMutation(body) : null;
      if (!outcome?.crewId) {
        setProblem(errorMessageFrom(body, FAILED));
        setBusy(false);
        return;
      }
      trackHostLoopStep("open", outcome);
      // The team page now holds the plan, so Back must not land on the old one.
      clearPlanCapability(plan.id);
      window.location.replace(crewPath(outcome.crewId));
    } catch {
      setProblem(offlineOrMessage(FAILED));
      setBusy(false);
    }
  }

  return (
    <NightSheet title="Your post in Vibes" onClose={onClose} actions={<>
      {problem ? <p role="alert">{problem}</p> : null}
      <Button size="large" shape="pill" disabled={busy} onClick={() => void post()}>
        <UsersRound size={ICON_SIZE.inline} aria-hidden="true" />{busy ? "Posting…" : `Post ${placesCount(places)} in Vibes`}
      </Button>
      <button type="button" className="nightAction" disabled={busy} onClick={onClose}>Keep it private</button>
    </>}>
      {handle ? <div className="nightScreen__lead"><NightFaces count={1} />{hostTeamLabel(handle, quiz)}</div> : null}
      <NightSummary pub={meetable.find((stop) => stop.venueId === meetingVenueId)!.venueName} when={nightWhen(plan.startTime)} />
      {price ? <p className="nightScreen__cost"><Beer size={ICON_SIZE.inline} aria-hidden="true" />{price}</p> : null}
      <label className="nightSheet__field" htmlFor={messageId}>
        Message for newcomers
        <textarea id={messageId} rows={2} maxLength={OPEN_CRAWL_DESCRIPTION_MAX} value={message} disabled={busy} aria-invalid={Boolean(wrong)} aria-describedby={wrong ? `${messageId}-wrong` : undefined}
          onChange={(event) => { setMessage(event.target.value); setWrong(""); }} />
      </label>
      {wrong ? <p id={`${messageId}-wrong`} role="alert">{wrong}</p> : null}
      <details className="nightSheet__more">
        <summary>More options</summary>
        {meetable.length > 1 ? (
          <label className="nightSheet__field">
            Meet at
            <select value={meetingVenueId} disabled={busy} onChange={(event) => setMeetingVenueId(event.target.value)}>
              {meetable.map((stop) => <option key={stop.venueId} value={stop.venueId}>{stop.venueName}</option>)}
            </select>
          </label>
        ) : null}
        <OpenCrawlTagPicker value={tags} onChange={setTags} disabled={busy} />
        <button type="button" className="openToNewPeoplePref__switch" role="switch" aria-label="New faces welcome"
          aria-checked={welcome} disabled={busy || !openToNewPeople} onClick={() => setNewFaces((value) => !value)}>
          <span>New faces welcome</span>
          <span className="openToNewPeoplePref__state" data-on={welcome ? "" : undefined}>{welcome ? "On" : "Off"}</span>
        </button>
        {openToNewPeople ? null : <p className="nightScreen__soft">Turn on <Link href="/u/you#open-to-new-people">Open to new people</Link> first.</p>}
      </details>
      <div className="nightSheet__notes">
        <NightNote icon={Eye}>Your host name, pub and time will be public. Only people you accept see who’s going.</NightNote>
        <NightNote icon={Globe2}>Your old invite link will open this {quiz ? "team" : "group"} page, where people ask to join. Friends already in keep their place.</NightNote>
        {later ? <NightNote icon={CalendarDays}>It shows in Vibes from a week before.</NightNote> : null}
      </div>
    </NightSheet>
  );
}

/** The price strangers will see. It is the public page's own rule, so a stop with no price means no price. */
function usePintPrice(venueIds: readonly string[]): string {
  const key = venueIds.join(",");
  const [price, setPrice] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void Promise.all(key.split(",").map(async (id) => {
      const response = await fetch(`/api/venue/${encodeURIComponent(id)}`, { signal: controller.signal });
      if (!response.ok) {
        discardBody(response);
        return null;
      }
      const { venue } = await response.json() as { venue: Parameters<typeof venueListedPint>[0] };
      return venueListedPint(venue);
    })).then((pints) => {
      const band = openCrawlSpendBand(pints);
      if (!controller.signal.aborted) setPrice(band ? formatOpenCrawlShareSpendBand(band) : "");
    }).catch(() => undefined);
    return () => controller.abort();
  }, [key]);
  return price;
}
