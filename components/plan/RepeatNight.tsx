"use client";

import type { Route } from "next";
import Link from "next/link";
import { ICON_SIZE } from "@/lib/iconScale";
import { CalendarDays, LockKeyhole, MapPin, Share2 } from "lucide-react";
import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";

import { useAuth } from "@/components/auth/authContext";
import { InviteSheet } from "@/components/plan/PlanInviteMates";
import { useRepeatPubs } from "@/components/plan/useRepeatPubs";
import RepeatNightArt from "@/components/plan/RepeatNightArt";
import RepeatPubPicker from "@/components/plan/RepeatPubPicker";
import { NightFaces, NightFact, NightNote, NightScreen, NightSheet } from "@/components/plan/nightScreen";
import { useCompletedMemberPlan, useMemberPlanReach, useMemberPlanReadStatus } from "@/components/plan/useMemberPlanForShare";
import { useRepeatNightPlan } from "@/components/plan/useRepeatNightPlan";
import { Button } from "@/components/ui/button";
import EmptyState from "@/components/ui/empty-state";
import { trackEvent } from "@/lib/analytics";
import { nextNightCommittedProps, readLastCrew, subscribeLastCrew } from "@/lib/lastCrew";
import { hostOnDateBounds, hostOnDateStartIso, HOST_ON_DATE_RANGE_LINE } from "@/lib/openCrawl";
import type { PlanState } from "@/lib/plan";
import { londonDateTimeInputFromIso } from "@/lib/planIntake";
import { restorePlanCapability } from "@/lib/planSessionCapability";
import {
  lastTimeWith, nightCalendarDay, nightWhen, repeatNightPlanBody, repeatNightPub, sameTimeNextWeek, type RepeatPub,
} from "@/lib/repeatNight";
import { numberPlanStops } from "@/lib/planStopNumbers";
import { repeatGroupPlan } from "@/lib/groupOuting";

const LAST_NIGHT = "Last night";

/** Only the host of a finished night gets the offer. Everyone else gets a way back. */
export default function RepeatNight({ planId }: { planId: string }) {
  const { user } = useAuth();
  const member = useCompletedMemberPlan();
  const read = useMemberPlanReadStatus();
  const { retry } = useMemberPlanReach();
  const [restored, setRestored] = useState<string | null>(null);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    let active = true;
    void restorePlanCapability(planId).catch(() => null).finally(() => { if (active) setRestored(planId); });
    return () => { active = false; };
  }, [planId]);

  const pubs = member?.role === "host" ? numberPlanStops(member.state.stops).map(stop =>
    repeatNightPub([stop]) ?? { venueId: stop.venueId, name: stop.venueName, area: "" }) : [];
  const [pub, ...more] = pubs;
  const startTime = member ? sameTimeNextWeek(member.state.plan.startTime, now) : null;
  if (member && pub && startTime && user) {
    return <NextNight key={`${user.id}:${planId}`} userId={user.id} last={member.state} pub={pub} more={more} startTime={startTime} now={now} />;
  }

  const back = { href: `/plan/${planId}`, label: LAST_NIGHT };
  if (!member && (read === "reading" || (read === "idle" && restored !== planId))) {
    return <NightScreen back={back} art={<RepeatNightArt month="" day="" />} title="Same time next week?"><p role="status">Finding your last night…</p></NightScreen>;
  }
  return (
    <EmptyState
      pageHeading
      title={read === "failed" ? "Couldn’t load your last night." : "This one’s for the host."}
      action={read === "failed"
        ? <Button onClick={retry}>Try again</Button>
        : <Link<string> href={`/plan/${planId}` as Route} prefetch={false}>Back to the night</Link>}
    >
      {read === "failed" ? "Check your connection, then try again." : "Whoever planned the night can set up the next one."}
    </EmptyState>
  );
}

type Sheet = "date" | "pub" | "invite" | "cancel";

function CancelRepeat({ saved, busy, problem, close, cancel }: {
  saved: boolean; busy: boolean; problem: string; close: () => void; cancel: () => void;
}) {
  return (
    <NightSheet title="Cancel this repeat?" onClose={() => { if (!busy) close(); }}
      actions={<button type="button" className="nightAction" disabled={busy} onClick={close}>Keep this repeat</button>}>
      <p>Your last night stays as it was. {saved ? "The new invite will stop working." : "You’ll lose your changes."}</p>
      {problem ? <p role="alert">{problem}</p> : null}
      <Button size="large" shape="pill" disabled={busy} onClick={cancel}>
        {busy ? "Cancelling…" : saved ? "Cancel this Plan" : "Discard changes"}
      </Button>
    </NightSheet>
  );
}

function NextNight({ userId, last, pub: lastPub, more, startTime, now }: {
  userId: string; last: PlanState; pub: RepeatPub; more: RepeatPub[]; startTime: string; now: number;
}) {
  const { draft, invite, change, cancel, markShared } = useRepeatNightPlan(
    `pubmax-repeat-night:${userId}:${last.plan.id}`, { pub: lastPub, more, startTime }, last.plan.id,
  );
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [selection, setSelection] = useState<{ url: string; token: string; night: PlanState } | null>(null);
  const [invited, setInvited] = useState<ReadonlySet<string>>(new Set());
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [said, setSaid] = useState("");
  const pubs = [draft.pub, ...draft.more];
  const { checked, retry } = useRepeatPubs(pubs);
  const replace = checked.findIndex(pub => pub.issue);
  const failed = checked.some(pub => pub.failed);
  const checking = checked.some(pub => pub.checking);
  const pub = checked[index] ?? checked[0]!;
  const [host, ...friends] = last.crew;
  const crew = useSyncExternalStore(subscribeLastCrew, readLastCrew, () => null);
  const names = friends.map(({ name }) => name).filter(Boolean);
  const previous = crew?.sourcePlanId === last.plan.id ? [...new Set([...names, ...crew.names.filter(name => name !== host?.name)])] : names;
  const when = nightWhen(draft.startTime);
  const edited = draft.startTime !== startTime || pubs.some((stop, index) => stop.venueId !== [lastPub, ...more][index]?.venueId);

  function open(next: Sheet) {
    if (busy) return;
    setProblem("");
    setSaid("");
    setSheet(next);
  }

  async function cancelDraft() {
    if (busy) return;
    setBusy(true);
    setProblem("");
    const result = await cancel();
    setBusy(false);
    if (!result.ok) return setProblem(result.message);
    setSelection(null);
    setInvited(new Set());
    setSheet(null);
    setIndex(0);
    setSaid("Repeat cancelled. Your last night hasn’t changed.");
  }

  async function openInvite() {
    if (busy || replace >= 0 || failed || checking) return;
    setProblem("");
    setSelection(null);
    if (Date.parse(draft.startTime) <= Date.now()) {
      setProblem("That time has gone. Pick another one.");
      return;
    }
    const route = repeatGroupPlan({
      plan: { ...last.plan, status: last.ending ? "completed" : last.plan.status }, stops: checked.map(({ venueId }, position) => ({ venueId, position })),
    }, londonDateTimeInputFromIso(draft.startTime) ?? "", new Date(), new Map(checked.map(stop => [stop.venueId, stop.name])));
    if (route.kind !== "draft" || Date.parse(route.startTime) !== Date.parse(draft.startTime)) {
      return setProblem("Pick a new time and check each pub.");
    }
    const [first, ...rest] = route.stops.map(({ venueId, venueName }) => ({ venueId, name: venueName, area: "" }));
    const body = first && repeatNightPlanBody({ pub: first, more: rest, startIso: route.startTime, hostName: host?.name ?? "" });
    if (!body) return setProblem("Choose a new time and a different listed pub for each stop.");
    setBusy(true);
    const result = await invite(body);
    setBusy(false);
    if (result.ok) { setSelection(result); open("invite"); }
    else setProblem(result.message);
  }

  async function save(next: { pub?: RepeatPub; startTime?: string }) {
    if (busy) return;
    setBusy(true);
    setProblem("");
    const stops = pubs.map((stop, i) => i === index && next.pub ? next.pub : stop);
    if (new Set(stops.map(stop => stop.venueId)).size !== stops.length) {
      setBusy(false);
      setProblem("That pub is already on the route.");
      return;
    }
    const result = await change(next.pub ? { pub: stops[0], more: stops.slice(1) } : next);
    setBusy(false);
    if (!result.ok) {
      setProblem(result.message);
      return;
    }
    setSheet(null);
    if (draft.shared) setSaid("Saved. The link you shared shows the change.");
  }

  function saveTime(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next = hostOnDateStartIso(String(form.get("date")), String(form.get("time")), Date.now());
    if (next) void save({ startTime: next });
    else setProblem(HOST_ON_DATE_RANGE_LINE);
  }

  function shared(line: string) {
    if (!draft.shared) trackEvent("next_night_committed", nextNightCommittedProps("completed_plan", null));
    markShared();
    setSaid(line);
  }

  const [date, time] = (londonDateTimeInputFromIso(draft.startTime) ?? "T").split("T");
  const bounds = hostOnDateBounds(now);
  const day = nightCalendarDay(draft.startTime);
  return (
    <>
      <NightScreen
        back={{ href: `/plan/${last.plan.id}`, label: LAST_NIGHT }}
        status={{ icon: LockKeyhole, label: draft.shared ? "Invite ready" : "Private draft" }}
        art={<RepeatNightArt month={day.month} day={day.day} />}
        title={draft.shared ? "Your invite’s ready" : edited ? "Your next night" : "Same time next week?"}
        actions={<>
          {said ? <p className="nightNote" role="status">{said}</p> : <NightNote icon={LockKeyhole}>No one’s added until they reply.</NightNote>}
          {problem && !sheet ? <p role="alert">{problem}</p> : null}
          {failed ? <Button onClick={retry}>Check pubs again</Button> : replace >= 0 ? (
            <Button size="large" shape="pill" data-primary-action="" onClick={() => { setIndex(replace); open("pub"); }}>Replace stop {replace + 1}</Button>
          ) : (
            <>
              <Button size="large" shape="pill" data-primary-action="" disabled={busy || checking} onClick={() => void openInvite()}>
                <Share2 size={ICON_SIZE.inline} aria-hidden="true" />{checking ? "Checking pubs…" : busy ? "Saving…" : draft.shared ? "Share again" : "Choose guests"}
              </Button>
              {draft.planId
                ? <Link<string> className="nightAction" href={`/plan/${draft.planId}#share` as Route} prefetch={false}>Open Plan and vote on times</Link>
                : <button type="button" className="nightAction" onClick={() => { setIndex(0); open("pub"); }}>Change the first pub</button>}
            </>
          )}
          {!draft.shared && (edited || draft.planId) ? (
            <button type="button" className="nightAction" disabled={busy} onClick={() => open("cancel")}>Cancel repeat</button>
          ) : null}
        </>}
      >
        <div className="nightScreen__facts">
          <NightFact icon={CalendarDays} title={when} label={`Change the time. ${when}`} onClick={() => open("date")} />
          {checked.map((stop, i) => (
            <NightFact key={i} icon={MapPin} title={`${i + 1}. ${stop.name}`} detail={stop.issue ?? (stop.failed ? "Couldn’t check this pub" : stop.area)}
              label={`Change stop ${i + 1}. ${stop.name}`} onClick={() => { setIndex(i); open("pub"); }} />
          ))}
        </div>
        {names.length ? (
          <div className="nightScreen__with nightScreen__rule">
            <NightFaces count={Math.min(names.length + 1, 4)} />
            <span>Last time with {lastTimeWith(names)}</span>
          </div>
        ) : null}
      </NightScreen>

      {sheet === "cancel" ? (
        <CancelRepeat saved={!!draft.planId} busy={busy} problem={problem} close={() => setSheet(null)} cancel={() => void cancelDraft()} />
      ) : null}
      {sheet === "date" ? (
        <NightSheet title="When shall we meet?" onClose={() => setSheet(null)}>
          <form className="nightSheet__form" onSubmit={saveTime}>
            <label className="nightSheet__field">Date<input type="date" name="date" min={bounds.min} max={bounds.max} defaultValue={date} required /></label>
            <label className="nightSheet__field">Time<input type="time" name="time" defaultValue={time} required /></label>
            {problem ? <p role="alert">{problem}</p> : null}
            <Button type="submit" size="large" shape="pill" disabled={busy}>{busy ? "Saving…" : "Save time"}</Button>
          </form>
        </NightSheet>
      ) : null}
      {sheet === "pub" ? (
        <NightSheet title="Pick a pub" onClose={() => setSheet(null)}
          actions={pub.issue ? null : <button type="button" className="nightAction" onClick={() => setSheet(null)}>Keep this pub</button>}>
          <RepeatPubPicker current={pub} busy={busy} onPick={(next) => void save({ pub: next })} />
          {problem ? <p role="alert">{problem}</p> : null}
        </NightSheet>
      ) : null}
      {sheet === "invite" && selection ? (
        <InviteSheet state={selection.night} inviteToken={selection.token} link={selection.url} previous={previous}
          invited={invited} onInvited={handle => setInvited(current => new Set(current).add(handle))}
          onShared={shared} onClose={() => setSheet(null)} />
      ) : null}
    </>
  );
}
