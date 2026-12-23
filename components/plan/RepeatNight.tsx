"use client";

import type { Route } from "next";
import Link from "next/link";
import { CalendarDays, LockKeyhole, MapPin, MessageCircle, Share2 } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

import { useAuth } from "@/components/auth/authContext";
import RepeatNightArt from "@/components/plan/RepeatNightArt";
import RepeatPubPicker from "@/components/plan/RepeatPubPicker";
import { NightFaces, NightFact, NightNote, NightScreen, NightSheet } from "@/components/plan/nightScreen";
import { useCompletedMemberPlan, useMemberPlanReach, useMemberPlanReadStatus } from "@/components/plan/useMemberPlanForShare";
import { useRepeatNightPlan } from "@/components/plan/useRepeatNightPlan";
import { Button } from "@/components/ui/button";
import EmptyState from "@/components/ui/empty-state";
import { trackEvent } from "@/lib/analytics";
import { nextNightCommittedProps } from "@/lib/lastCrew";
import { hostOnDateBounds, hostOnDateStartIso, HOST_ON_DATE_RANGE_LINE } from "@/lib/openCrawl";
import { openExternalTab } from "@/lib/openExternalTab";
import type { PlanState } from "@/lib/plan";
import { londonDateTimeInputFromIso } from "@/lib/planIntake";
import { restorePlanCapability } from "@/lib/planSessionCapability";
import {
  lastTimeWith, nightCalendarDay, nightWhen, repeatNightInviteText, repeatNightPlanBody, repeatNightPub,
  repeatPubArea, sameTimeNextWeek, type RepeatPub,
} from "@/lib/repeatNight";
import { discardBody } from "@/lib/responseBody";
import { whatsappShareHref } from "@/lib/shareArtifacts";
import { recordShare } from "@/lib/shareSheet";
import { closedPubLine, pubClosureLabel } from "@/lib/verifiedClosedPubs";

const LAST_NIGHT = "Last night";

/** Only the host of a finished one-pub night gets the offer. Everyone else gets a way back. */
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

  const pub = member?.role === "host" ? repeatNightPub(member.state.stops) : null;
  const startTime = member ? sameTimeNextWeek(member.state.plan.startTime, now) : null;
  if (member && pub && startTime && user) {
    return <NextNight key={`${user.id}:${planId}`} userId={user.id} last={member.state} pub={pub} startTime={startTime} now={now} />;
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
      {read === "failed" ? "Check your connection, then try again." : "Whoever planned a one-pub night can set up the next one."}
    </EmptyState>
  );
}

type Sheet = "date" | "pub" | "invite";

function NextNight({ userId, last, pub: lastPub, startTime, now }: {
  userId: string; last: PlanState; pub: RepeatPub; startTime: string; now: number;
}) {
  const { draft, invite, change, markShared } = useRepeatNightPlan(`pubmax-repeat-night:${userId}:${last.plan.id}`, { pub: lastPub, startTime });
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [said, setSaid] = useState("");
  const venue = usePubCheck(draft.pub);

  const { pub } = draft;
  const [host, ...friends] = last.crew;
  const names = friends.map(({ name }) => name).filter(Boolean);
  const when = nightWhen(draft.startTime);
  const edited = draft.startTime !== startTime || pub.venueId !== lastPub.venueId;
  const text = repeatNightInviteText(pub.name, draft.startTime);

  function open(next: Sheet) {
    setProblem("");
    setSaid("");
    setSheet(next);
  }

  async function openInvite() {
    open("invite");
    setLink("");
    if (Date.parse(draft.startTime) <= Date.now()) {
      setProblem("That time has gone. Pick another one.");
      return;
    }
    const body = repeatNightPlanBody({
      pub, startIso: draft.startTime, hostName: host?.name ?? "", context: last.context, samePub: pub.venueId === lastPub.venueId,
    });
    if (!body) return;
    setBusy(true);
    const result = await invite(body);
    setBusy(false);
    if (result.ok) setLink(result.url);
    else setProblem(result.message);
  }

  async function save(next: { pub?: RepeatPub; startTime?: string }) {
    if (busy) return;
    setBusy(true);
    setProblem("");
    const result = await change(next);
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

  function left(channel: "whatsapp" | "copy", line: string) {
    recordShare("plan", channel);
    if (channel === "whatsapp") trackEvent("plan_invite_sent", { channel });
    else trackEvent("plan_invite_link_copied");
    if (!draft.shared) trackEvent("next_night_committed", nextNightCommittedProps("completed_plan", null));
    markShared();
    setSheet(null);
    setSaid(line);
  }

  function whatsapp() {
    // Opening WhatsApp is all we can see. Who gets the message is up to the host.
    if (openExternalTab(whatsappShareHref(text, link))) left("whatsapp", "Pick who gets it in WhatsApp.");
    else setProblem("WhatsApp didn’t open. Copy the link instead.");
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(`${text} ${link}`);
      left("copy", "Invite link copied.");
    } catch {
      setProblem("Couldn’t copy the link. Try again.");
    }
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
          {venue.closed ? (
            <Button size="large" shape="pill" data-primary-action="" onClick={() => open("pub")}>Pick another pub</Button>
          ) : (
            <>
              <Button size="large" shape="pill" data-primary-action="" disabled={busy} onClick={() => void openInvite()}>
                <Share2 size={20} aria-hidden="true" />{draft.shared ? "Share again" : "Invite the gang"}
              </Button>
              {draft.shared && draft.planId
                ? <Link<string> className="nightAction" href={`/plan/${draft.planId}` as Route} prefetch={false}>See your plan</Link>
                : <button type="button" className="nightAction" onClick={() => open("pub")}>Pick another pub</button>}
            </>
          )}
        </>}
      >
        <div className="nightScreen__facts">
          <NightFact icon={CalendarDays} title={when} label={`Change the time. ${when}`} onClick={() => open("date")} />
          <NightFact icon={MapPin} title={pub.name} detail={venue.closed ?? venue.area} label={`Change the pub. ${pub.name}`} onClick={() => open("pub")} />
        </div>
        {names.length ? (
          <div className="nightScreen__with nightScreen__rule">
            <NightFaces count={Math.min(names.length + 1, 4)} />
            <span>Last time with {lastTimeWith(names)}</span>
          </div>
        ) : null}
      </NightScreen>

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
          actions={venue.closed ? null : <button type="button" className="nightAction" onClick={() => setSheet(null)}>Keep this pub</button>}>
          <RepeatPubPicker current={pub} busy={busy} onPick={(next) => void save({ pub: next })} />
          {problem ? <p role="alert">{problem}</p> : null}
        </NightSheet>
      ) : null}
      {sheet === "invite" ? (
        <NightSheet title="Invite the gang" onClose={() => setSheet(null)}
          actions={problem && !link ? <Button size="large" shape="pill" disabled={busy} onClick={() => void openInvite()}>Try again</Button> : <>
            <Button size="large" shape="pill" disabled={!link} onClick={whatsapp}><MessageCircle size={20} aria-hidden="true" />Share on WhatsApp</Button>
            <button type="button" className="nightAction" disabled={!link} onClick={() => void copy()}>Copy invite link</button>
          </>}>
          <div className="nightSheet__card">
            <strong>{pub.name}</strong>
            <p>{when}</p>
            <p className="nightScreen__soft">Who’s in?</p>
          </div>
          {problem ? <p role="alert">{problem}</p>
            : link ? <NightNote icon={LockKeyhole}>Only people with the link can reply.</NightNote>
              : <p className="nightNote" role="status">Making your invite…</p>}
        </NightSheet>
      ) : null}
    </>
  );
}

/** Is this pub still open to plan at, and where is it? A check that fails leaves the save to decide. */
function usePubCheck(pub: RepeatPub): { closed: string | null; area: string } {
  const [checked, setChecked] = useState<{ venueId: string; gone: boolean; area: string } | null>(null);
  const label = pubClosureLabel(pub.venueId);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/venue/${encodeURIComponent(pub.venueId)}`, { signal: controller.signal }).then(async (response) => {
      if (!response.ok) {
        discardBody(response);
        if (response.status === 404) setChecked({ venueId: pub.venueId, gone: true, area: "" });
        return;
      }
      const { venue } = await response.json() as { venue?: { primaryBorough?: string } };
      setChecked({ venueId: pub.venueId, gone: false, area: repeatPubArea(pub.venueId, venue?.primaryBorough) });
    }).catch(() => undefined);
    return () => controller.abort();
  }, [pub.venueId]);
  const current = checked?.venueId === pub.venueId ? checked : null;
  return {
    closed: label ? closedPubLine(pub.name, label) : current?.gone ? "This pub is no longer listed." : null,
    area: current?.area || pub.area || repeatPubArea(pub.venueId, null),
  };
}
