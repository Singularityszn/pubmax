"use client";

import type { Route } from "next";
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import VenueImage from "@/components/media/VenueImage";
import NightShareSheet from "@/components/plan/NightShareSheet";
import { NightSheet } from "@/components/plan/nightScreen";
import { useRepeatNightPlan, type RepeatNightDraft } from "@/components/plan/useRepeatNightPlan";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import type { WeeklyOpeningHours } from "@/lib/busyness";
import { GUEST_HOST_NAME } from "@/lib/guestPlan";
import { guestPlanHorizon } from "@/lib/guestPlanNight";
import { markGuestPlanShared } from "@/lib/guestPlanDevice";
import { listedShutAt, meetHereStartIso } from "@/lib/meetHereTonight";
import { hostOnDateBounds, hostOnDateStartIso } from "@/lib/openCrawl";
import { defaultLondonStartInput, londonDateTimeInputFromIso, londonDateTimeInputToIso, londonNightsAhead, tonightLondonStartInput } from "@/lib/planIntake";
import { planInviteShareUrl } from "@/lib/planCrewInviteUrl";
import { refreshRepeatInvite } from "@/lib/planInviteTokenClient";
import { planNewYearHoursNote } from "@/lib/planPresentation";
import { nextPlanDayChange, planDayChoices, planStartLabel } from "@/lib/planWhen";
import { nightWhen, repeatNightInviteText, repeatNightPlanBody } from "@/lib/repeatNight";

import "./meetHereSheet.css";

const TITLE = "Invite friends here";
const PHOTO_TIME = "2026-12-31T20:26";
const PHOTO_AT = Date.parse(PHOTO_TIME + ":00Z");
const PHOTO_LINE = "One last photo together in 2026?";

type SavedMeeting = { id: string; startTime: string };
export type MeetHereClosed = { said: string; plan?: SavedMeeting } | null;

type MeetingPub = { venueId: string; name: string; address: string; imageUrl: string };

function MeetHerePub({ pub }: { pub: MeetingPub }) {
  return (
    <div className="meetHerePub">
      {pub.imageUrl && <div className="meetHerePub__photo">
        <VenueImage sources={[{ url: pub.imageUrl, provenance: "chain" }]} alt="" venueName={pub.name}
          credit="icon" fill fit="cover" frame="cover" sizes="80px" maxWidth={384} unavailableFallback={null} />
      </div>}
      <div className="nightFact__words">
        <strong>{pub.name}</strong>
        {pub.address && <span>{pub.address}</span>}
      </div>
    </div>
  );
}

function meetingStart(draft: RepeatNightDraft, input: string, now: number) {
  // The displayed minute cannot identify the stored instant during the autumn clock change.
  if (draft.planId || draft.request) return Date.parse(draft.startTime) > now ? draft.startTime : null;
  const [date = "", time = ""] = input.split("T");
  return hostOnDateStartIso(date, time, now);
}

function MeetingTimeNote({ shut, valid, warning }: { shut: boolean; valid: boolean; warning: string | null }) {
  if (shut) return <p role="alert">The listed hours say it’s shut then. Pick another time.</p>;
  if (!valid) return <p role="alert">Pick a future time within the dates shown.</p>;
  return warning ? <p>{warning} You may need a ticket.</p> : null;
}

function meetingAvailability(start: string | null, input: string, max: string, hours?: WeeklyOpeningHours) {
  const shut = !!start && listedShutAt(start, hours);
  return { shut, valid: !!start && !shut && input <= max };
}

function meetingDays(input: string, now: number, max: string, hours?: WeeklyOpeningHours) {
  const date = new Date(now);
  const suggestion = tonightLondonStartInput(date);
  const selected = suggestion && londonNightsAhead(input, date);
  // Keep a chosen start visibly selected across a quarter change or midnight.
  const tonight = suggestion && selected && selected.nights === 0 && !selected.past && input <= suggestion ? input : suggestion;
  // Suggest a fresh evening when the selected time expires. Only the host changes the actual input.
  const fallback = defaultLondonStartInput(date);
  const basis = londonDateTimeInputToIso(input, date) ? input : fallback;
  const nextEvening = !tonight && londonNightsAhead(fallback, date)?.nights === 1;
  const days = planDayChoices(basis, date, tonight).map(day => {
    const key = day.value.slice(0, 10);
    const retired = nextEvening && londonNightsAhead(day.value, date)?.nights === 0;
    const expired = key === fallback.slice(0, 10) && (retired || !londonDateTimeInputToIso(day.value, date));
    // Only the night of the late shortcut also needs a separate evening choice.
    const laterDay = tonight && key > tonight.slice(0, 10);
    const value = expired ? fallback : laterDay ? key + basis.slice(10) : day.value;
    const showTime = expired || tonight?.slice(0, 10) === key;
    const label = showTime ? planStartLabel(value, date) ?? day.label : day.label;
    return { value, chosen: value === input, key, label };
  });
  if (tonight) {
    days.unshift({ value: tonight, label: planStartLabel(tonight, date) ?? tonight, chosen: input === tonight, key: "late" });
  }
  return days.slice(0, 3).map(day => {
    const start = londonDateTimeInputToIso(day.value, date);
    const { valid, shut } = meetingAvailability(start, day.value, max, hours);
    return { ...day, valid, shut, start: start ? Date.parse(start) : null };
  });
}

function MeetingTimeFields({ timeField, days, input, edit, min, max, offerPhoto, savedTime, pending, busy, shut, valid, warning }: {
  timeField: React.Ref<HTMLInputElement>; days: ReturnType<typeof meetingDays>; input: string; edit: (value: string) => void; min: string; max: string; offerPhoto: boolean;
  savedTime: string | null; pending: boolean; busy: boolean; shut: boolean; valid: boolean; warning: string | null;
}) {
  return (
    <>
      {savedTime ? <p>{nightWhen(savedTime)}</p> : <>
        {!pending && (
          <div role="group" aria-label="Day" className="meetHereDays">
            {days.map(({ value, chosen, label, valid: available, shut: closed, key }) => (
              <Chip key={key} value={value} aria-pressed={chosen} disabled={busy || !available} onClick={() => edit(value)}>
                {label}{closed && <> · Shut at {value.slice(11)}</>}
              </Chip>
            ))}
          </div>
        )}
        <label className="nightSheet__field">When (London time)
          <input ref={timeField} type="datetime-local" required min={min + "T00:00"} max={max}
            value={input} disabled={busy || pending} onChange={event => edit(event.target.value)} />
        </label>
        {offerPhoto && input !== PHOTO_TIME && !pending && <button type="button" className="nightAction" disabled={busy} onClick={() => edit(PHOTO_TIME)}>
          One last photo · 31 Dec at 20:26
        </button>}
      </>}
      {input && <MeetingTimeNote shut={shut} valid={valid} warning={warning} />}
      {pending && !busy && <p>Try again with the same time so you don’t make two plans.</p>}
    </>
  );
}

export default function MeetHereSheet({ userId, hostName, pub, openingHours, planHref, previousPlan: lastSaved, minimised, paused, onMinimise, onClose }: {
  userId: string | null; hostName: string | null;
  pub: MeetingPub;
  openingHours: WeeklyOpeningHours | undefined;
  planHref: Route;
  previousPlan?: SavedMeeting;
  minimised: boolean;
  paused: boolean;
  onMinimise: () => void;
  onClose: (closed: MeetHereClosed) => void;
}) {
  const [now, setNow] = useState(Date.now);
  const guest = userId === null;
  const { draft, previousPlan: restored, invite, checkSave, change, cancel, markShared } = useRepeatNightPlan(
    `pubmax-meet-here:${userId ?? "guest"}:${pub.venueId}`,
    { pub: { venueId: pub.venueId, name: pub.name, area: "" }, startTime: meetHereStartIso(new Date(now)) ?? "" },
    undefined, { guestHost: guest },
  );
  const [previousPlan, setPreviousPlan] = useState(lastSaved ?? restored);
  const [input, setInput] = useState(() => londonDateTimeInputFromIso(draft.startTime) ?? "");
  const [note, setNote] = useState<string | null>(null);
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [kept, setKept] = useState(false);
  const [copied, setCopied] = useState("");
  const saving = useRef(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const bounds = hostOnDateBounds(now);
  const max = guest ? londonDateTimeInputFromIso(new Date(guestPlanHorizon(now)).toISOString())! : bounds.max + "T23:59";
  const photo = input === PHOTO_TIME;
  const offerPhoto = bounds.min >= "2026-12-27" && now < PHOTO_AT;
  const line = note ?? (photo ? PHOTO_LINE : "Who’s in?");
  const start = meetingStart(draft, input, now);
  const { shut, valid } = meetingAvailability(start, input, max, openingHours);
  const warning = planNewYearHoursNote(start);
  const days = meetingDays(input, now, max, openingHours);
  const timeField = useRef<HTMLInputElement>(null);
  const focusedChoice = useRef<{ button: HTMLButtonElement; value: string } | null>(null);
  useLayoutEffect(() => {
    const previous = focusedChoice.current;
    focusedChoice.current = null;
    if (!previous) return;
    const { button, value } = previous;
    if (button.isConnected && !button.disabled && button.value === value) return;
    if (document.activeElement === document.body || document.activeElement === button) {
      timeField.current?.focus();
    }
  }, [now]);
  const nextStart = Math.min(...days.map(day => day.start ?? Infinity));
  // A tab can stay open through midnight. Retire the shortcut and any elapsed start without polling.
  useEffect(() => {
    const expiry = Math.min(
      nextPlanDayChange(new Date(now)), nextStart,
      start ? Date.parse(start) : Infinity, offerPhoto ? PHOTO_AT : Infinity,
    );
    const refresh = () => {
      const focus = document.activeElement;
      if (focus instanceof HTMLButtonElement && timeField.current?.closest("dialog")?.contains(focus)) {
        focusedChoice.current = { button: focus, value: focus.value };
      }
      setNow(Date.now());
    };
    const delay = Math.max(0, expiry - Date.now());
    const timer = Number.isFinite(delay) ? window.setTimeout(refresh, Math.min(delay, 2_147_483_647)) : undefined;
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [nextStart, now, offerPhoto, start]);
  const text = repeatNightInviteText(pub.name, start ?? draft.startTime, line, pub.address);

  function edit(value: string) {
    setNow(Date.now());
    setInput(value);
    setProblem("");
    setCopied("");
  }

  async function make() {
    if (saving.current || shut) return;
    const iso = meetingStart(draft, input, Date.now());
    if (!iso || input > max || iso !== start) return setNow(Date.now());
    saving.current = true;
    setBusy(true);
    setProblem("");
    setCopied("");
    try {
      if (!draft.planId && iso !== draft.startTime) await change({ startTime: iso });
      const body = repeatNightPlanBody({ pub: draft.pub, startIso: iso, hostName: guest ? GUEST_HOST_NAME : hostName ?? "" });
      if (!body) return setProblem("Couldn’t make this invite. Try planning a night instead.");
      setPreviousPlan(null);
      const result = await invite(body);
      if (result.ok) setLink(result.url);
      else setProblem(result.message);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  async function verifyLink() {
    const signal = readProviderAccountSignal();
    const current = draft.planId && await refreshRepeatInvite(draft.planId, {
      venueIds: [pub.venueId], startTime: draft.startTime,
    }).catch(() => null);
    if (!active.current || signal.aborted) return false;
    if (current && planInviteShareUrl(current.token, window.location.href) === link) return true;
    setLink("");
    setProblem("Couldn’t confirm this invite. Check the plan before sharing.");
    return false;
  }

  async function copyMessage() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("Message copied without a link.");
    } catch {
      setCopied("Select the message above to copy it.");
    }
  }

  function finish(said: string) {
    const plan = draft.planId ? { id: draft.planId, startTime: draft.startTime } : undefined;
    onClose({ said, plan });
  }

  function close() {
    if (!busy && draft.planId && !start) return finish("Plan saved.");
    // Keep the host's words in this editor. A reopened link needs a fresh Plan read.
    if (!busy) setLink("");
    onMinimise();
  }

  async function recover() {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    const result = await checkSave();
    saving.current = false;
    setBusy(false);
    setProblem(result.ok ? "" : result.message);
  }

  async function callOff() {
    setBusy(true);
    setProblem("");
    const result = await cancel();
    if (!active.current) return;
    if (result.ok) return onClose({ said: "Plan cancelled." });
    setBusy(false);
    setProblem(result.message);
    setKept(result.kept === true);
  }

  if (paused) return null;
  const previous = earlierMeeting(previousPlan, draft, busy, minimised);
  if (minimised) return <>
    <MeetHereProgress pending={busy} problem={problem} planId={draft.planId} />
    {previous}
  </>;

  if ((!start || shut) && (draft.planId || draft.request)) return (
    <MeetingReceipt closedTime={shut ? nightWhen(draft.startTime) : null} planHref={planHref}
      planId={draft.planId} busy={busy} message={text} problem={problem} copied={copied}
      copy={copyMessage} recover={recover} close={close}
      restart={async () => {
        if (busy || draft.planId) return;
        await cancel();
        setNote(null);
        edit(londonDateTimeInputFromIso(meetHereStartIso(new Date()) ?? "") ?? "");
      }} />
  );
  if (link) return (
    <NightShareSheet
      title={TITLE} heading={pub.name} when={nightWhen(draft.startTime)} line={line} text={text}
      link={link} problem={problem} busy={busy} surface="meet_here" verifyLink={verifyLink} onCopyBusy={setBusy}
      onCancel={!guest && !draft.shared && !kept ? callOff : undefined}
      onRetry={make}
      onShared={(said, dismissed) => {
        if (!active.current) return;
        markShared();
        if (guest && draft.planId) markGuestPlanShared(draft.planId);
        if (!dismissed) finish(said);
      }}
      onClose={close}
    />
  );

  return (
    <NightSheet title={TITLE} onClose={close} actions={
      <MeetingActions busy={busy} valid={valid} planId={draft.planId} planHref={planHref} make={make} />
    }>
      {previous}
      <MeetHerePub pub={pub} />
      <MeetingTimeFields timeField={timeField} days={days} input={input} edit={edit} min={bounds.min} max={max} offerPhoto={offerPhoto}
        savedTime={draft.planId ? draft.startTime : null} pending={!!draft.request} busy={busy}
        shut={shut} valid={valid} warning={warning} />
      <label className="nightSheet__field">Group message
        <textarea rows={2} maxLength={200} value={line} disabled={busy} onChange={event => { setNote(event.target.value); setCopied(""); }} />
      </label>
      {draft.planId && !busy && <Link<string> className="nightAction" href={planHref} prefetch={false}>Plan another night</Link>}
      {guest && !draft.planId && <p className="nightScreen__soft">No sign-up needed. Manage your plan in this browser.</p>}
      {problem && <>
        <p role="alert">{problem}</p>
        {!draft.planId && <>
          <p className="meetHereMessage">{text}</p>
          <button type="button" className="nightAction" onClick={() => void copyMessage()}>Copy message without a link</button>
          {copied && <p role="status">{copied}</p>}
        </>}
      </>}
    </NightSheet>
  );
}

function earlierMeeting(previousPlan: SavedMeeting | null | undefined, draft: RepeatNightDraft, busy: boolean, minimised: boolean) {
  return previousPlan && !draft.planId && !draft.request && !busy ? (
    <Link<string> className={minimised ? "pubPage__more" : "nightAction"} href={`/plan/${previousPlan.id}` as Route} prefetch={false}>
      See your earlier plan · {nightWhen(previousPlan.startTime)}
    </Link>
  ) : null;
}

function MeetingActions({ busy, valid, planId, planHref, make }: {
  busy: boolean; valid: boolean; planId: string | null; planHref: Route; make: () => void;
}) {
  return (
    <>
      <Button size="large" shape="pill" disabled={busy || !valid} onClick={() => void make()}>
        {busy ? "Making your link…" : planId ? "Show invite link" : "Make invite link"}
      </Button>
      {busy ? null : planId
        ? <Link<string> className="nightAction" href={`/plan/${planId}` as Route} prefetch={false}>See your plan</Link>
        : <Link<string> className="nightAction" href={planHref} prefetch={false}>Plan a night instead</Link>}
    </>
  );
}

function MeetHereProgress({ pending, problem, planId }: { pending: boolean; problem: string; planId: string | null }) {
  if (!pending && !problem && !planId) return null;
  return (
    <p className="pubPage__said" role="status">
      {pending ? "Updating your plan…" : problem || "Plan saved."}
      {!pending && planId ? <> <Link<string> className="pubPage__more" href={`/plan/${planId}` as Route} prefetch={false}>See your plan</Link></> : null}
    </p>
  );
}

function MeetingReceipt({ closedTime, planHref, planId, busy, message, problem, copied, copy, recover, close, restart }: {
  closedTime: string | null; planHref: Route;
  planId: string | null; busy: boolean; message: string; problem: string; copied: string;
  copy: () => void; recover: () => void; close: () => void; restart: () => void;
}) {
  return (
    <NightSheet title={TITLE} onClose={close}>
      {closedTime ? <p>You picked {closedTime}. The listed hours say it’s shut then.</p>
        : <p>The meeting time has passed.</p>}
      {planId ? <>
        <Link<string> className="nightAction" href={`/plan/${planId}` as Route} prefetch={false}>See your plan</Link>
        {closedTime && <Link<string> className="nightAction" href={planHref} prefetch={false}>Plan another night</Link>}
      </> : <>
        {!closedTime && <p className="meetHereMessage">{message}</p>}
        {problem && <p role="status">{problem}</p>}
        <Button size="large" shape="pill" disabled={busy} onClick={recover}>Check saved plan</Button>
        {!closedTime && <button type="button" className="nightAction" onClick={copy}>Copy message without a link</button>}
        {!closedTime && copied && <p role="status">{copied}</p>}
        <button type="button" className="nightAction" disabled={busy} onClick={restart}>Start another invite</button>
      </>}
    </NightSheet>
  );
}
