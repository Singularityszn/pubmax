"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, Plus, RefreshCw } from "lucide-react";
import SiteNav from "@/components/nav/SiteNav";
import { Button } from "@/components/ui/button";
import type { OutingHome, OutingView } from "@/lib/hostedOutings.server";
import { londonDateTimeInputFromIso } from "@/lib/planIntake";
import { CopyLink, HostTools, GuestTools } from "./OutingRoster";
import OutingActivities from "./OutingActivities";
import "./hostedNights.css";

const allNights = "/tonight?gather=all";
const when = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short",
  hour: "numeric", minute: "2-digit" });
const notices: Record<string, string> = {
  updated: "Saved.", rotated: "The old link no longer works.", reminded: "Eligible guests can see the reminder here.",
  attended: "Checked in.", used: "Already checked in.", full: "There’s no room for that party. Try the waiting list.",
  closed: "That window has closed.", invalid: "Check those details.", denied: "You can’t do that.", stale: "That offer has changed.",
  expired: "That offer has expired.", "wrong-date": "This code is for a different date.", unavailable: "Check the booking with the host.",
};
type Fields = NonNullable<OutingView["edit"]>;
type Send = (action: Record<string, unknown>) => void;

function Editor({ current, save }: { current?: OutingView; save: (fields: Fields) => void }) {
  const edit = current?.edit;
  const start = current ? londonDateTimeInputFromIso(current.date.start) : "";
  const finish = current?.date.finish ? londonDateTimeInputFromIso(current.date.finish) : "";
  return <form className="outingStack" onSubmit={(e) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const field = (name: string) => String(data.get(name) ?? "").trim();
    save({
      title: field("title"), organiser: edit?.organiser ?? field("organiser"), format: edit?.format ?? field("format") as Fields["format"],
      meetingPoint: field("meeting"), start: field("start"), finish: field("finish"), after: field("after"), fallback: field("fallback"),
      visibility: field("public") ? "public" : "private", hideGuests: !field("names"),
      capacity: edit?.capacity ?? Number(field("capacity")), weeks: edit?.weeks ?? Number(field("weeks")),
      table: edit?.table ?? data.has("table"),
      targetPence: edit?.targetPence ?? Math.round(Number(field("target")) * 100), question: edit?.question ?? field("question"),
    });
  }}>
    <label>Event name<input name="title" maxLength={80} required defaultValue={edit?.title} placeholder="Sunday stroll" /></label>
    {!edit && <>
      <label>Host or club<input name="organiser" maxLength={80} required /></label>
      <label>What’s on<select name="format">{["Walk", "Coffee", "Dinner", "Activity", "Crawl"].map((s) =>
        <option key={s} value={s.toLowerCase()}>{s}</option>)}</select></label>
    </>}
    <label>Meeting point for confirmed guests<input name="meeting" required maxLength={80} defaultValue={edit?.meetingPoint} /></label>
    <label>Start in London<input name="start" type="datetime-local" required defaultValue={start ?? ""} /></label>
    <label>Finish, if known<input name="finish" type="datetime-local" defaultValue={finish ?? ""} /></label>
    {!edit && <div className="outingPair">
      <label>Places, including you<input name="capacity" type="number" min={4} max={20} defaultValue={8} required /></label>
      <label>Weekly dates<input name="weeks" type="number" min={1} max={12} defaultValue={1} required /></label>
    </div>}
    <details><summary>More details</summary><div className="outingStack">
      <label>Pub afterwards<input name="after" maxLength={120} defaultValue={edit?.after} /></label>
      <label>Wet weather plan<input name="fallback" maxLength={120} defaultValue={edit?.fallback} /></label>
      {!edit && <>
        <label>Optional yes or no question<input name="question" maxLength={120} /></label>
        <label>Voluntary group pot (£)<input name="target" inputMode="decimal" type="number" step=".01" min={0} max={10000} /></label>
        <label><input name="table" type="checkbox" /> Try a table request for 6 or more. Guests see the place an hour before.</label>
      </>}
    </div></details>
    <label><input type="checkbox" name="public" defaultChecked={edit?.visibility === "public"} /> List this on my public calendar</label>
    <label><input type="checkbox" name="names" defaultChecked={!!edit && !edit.hideGuests} /> Show names to confirmed guests</label>
    <Button type="submit" size="large">{edit ? "Save this date" : "Create event"}</Button>
  </form>;
}

function Dates({ home, club, send }: { home: OutingHome; club?: string; send: Send }) {
  const feed = "/api/vibes/nights?calendar=" + encodeURIComponent(club ?? "");
  const dates = (entries: OutingHome["mine"]) => entries.map((entry) => <li key={entry.id}>
    <Link href={`/tonight?gather=${entry.id}`} prefetch={false}>
      <strong>{entry.title}</strong><span>{entry.cancelled ? "Cancelled · " : ""}{when.format(Date.parse(entry.start))} · {entry.organiser}</span>
    </Link>
  </li>);
  const shared = home.publicDates.filter((d) => !home.mine.some(({ id }) => d.id === id));
  return <>
    <h1>{club ? shared[0]?.organiser ?? "Club calendar" : "Events"}</h1>
    {!club && <Button asChild size="large"><Link href="/tonight?gather=new"><Plus size={18} />Host an event</Link></Button>}
    {!!home.mine.length && <section><h2>Your dates</h2><ul>{dates(home.mine)}</ul></section>}
    <section><h2>Coming up</h2>{shared.length ? <ul>{dates(shared)}</ul> : <p>No public dates coming up.</p>}</section>
    {club && home.canFollow && <section className="outingStack">
      <a href={feed} download="events.ics">Download public calendar</a>
      <Button variant="secondary" onClick={() => send({ type: "subscription", enabled: !home.subscription })}>
        {home.subscription ? "Stop following" : "Follow this calendar"}
      </Button>
      {home.subscription && <>
        <p>Subscribe in your calendar app to see changed and cancelled dates. Stopping revokes this link.</p>
        <CopyLink path={feed + "&subscription=" + home.subscription} label="Copy subscription link" />
      </>}
    </section>}
  </>;
}

function Night({ event, send, embedded }: { event: OutingView; send: Send; embedded: boolean }) {
  const { date, details } = event;
  const [editing, setEditing] = useState(false);
  const [revision, setRevision] = useState(date.revision);
  if (editing && revision === date.revision && !date.cancelled && event.edit) return <>
    <h1>Change this date</h1>
    <Editor current={event} save={(edit) => send({ type: "edit", edit, revision })} />
    <Button variant="ghost" onClick={() => setEditing(false)}>Back to event</Button>
  </>;
  return <>
    <header className="outingIntro">
      <Link href={`${allNights}&club=${event.club}`} prefetch={false}>{date.organiser}</Link>
      <h1>{date.title}</h1>
      <p><CalendarDays size={18} aria-hidden="true" /> {when.format(Date.parse(date.start))}
        {date.finish && <> to {when.format(Date.parse(date.finish))}</>} · London</p>
    </header>
    {date.cancelled ? <h2>This event was cancelled.</h2> : <>
      {event.reminded && <p role="status">A reminder from your host. Check the time and meeting point before you set off.</p>}
      {event.reveal?.status === "scheduled" && <p>The meeting point appears {when.format(event.reveal.revealAt)} London time.</p>}
      {event.awaitingTable && <p role="status">No table confirmed. Check with the host before travelling.</p>}
      {details && <section className="outingPlace"><h2>{details.meetingPoint}</h2>
        {details.after && <p>Afterwards · {details.after}</p>}{details.fallback && <p>If it rains · {details.fallback}</p>}
        {event.displayed.names && <p>Coming along · {event.displayed.names.join(", ")}</p>}
      </section>}
      {event.owner && !embedded && <Button variant="secondary" onClick={() => {
        setRevision(date.revision); setEditing(true);
      }}>Edit this date</Button>}
      {!embedded && event.roster && <HostTools event={event} send={send} />}
      <GuestTools event={event} send={send} embedded={embedded} />
      {!embedded && <OutingActivities event={event} send={send} />}
    </>}
  </>;
}

export default function HostedNights({ id, club, embedded }: { id: string; club?: string; embedded: boolean }) {
  const [data, setData] = useState<OutingHome | OutingView | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const nonce = useRef("");
  const load = useCallback(async (action: Record<string, unknown> = { type: "read" }) => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    const fragment = new URLSearchParams(location.hash.slice(1));
    const invitation = fragment.get("invitation") ?? "";
    if (!nonce.current) nonce.current = crypto.randomUUID();
    const body = id === "new" ? { kind: "create", fields: action, nonce: nonce.current }
      : id === "all" && action.type === "subscription" ? { kind: "subscription", club, enabled: action.enabled }
      : id === "all" ? { kind: "home", club }
      : embedded ? { kind: "registration", id, key: fragment.get("registration"), action }
      : { kind: "event", id, invitation, action };
    try {
      const response = await fetch("/api/vibes/nights", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: controller.signal,
      });
      const answer = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok) {
        setError(answer.error ?? "Could not load the event.");
        if (action.type === "read" || [401, 403, 404, 409].includes(response.status)) setData(null);
      } else if (id === "new") location.replace("/tonight?gather=" + encodeURIComponent(answer.id));
      else setData(answer);
    } catch {
      if (!controller.signal.aborted) setError("Could not reach the event. Try again.");
    } finally {
      if (request.current === controller) { request.current = null; setBusy(false); }
    }
  }, [id, club, embedded]);
  useEffect(() => {
    if (id === "new") return;
    const refresh = () => { if (!document.hidden) void load(); };
    const clear = () => { request.current?.abort(); request.current = null; setData(null); };
    const change = () => { clear(); refresh(); };
    refresh();
    window.addEventListener("hashchange", change);
    window.addEventListener("pageshow", refresh);
    window.addEventListener("pagehide", clear);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      request.current?.abort(); request.current = null;
      window.removeEventListener("hashchange", change);
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener("pagehide", clear);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [id, load]);
  const notice = data && "result" in data ? notices[data.result] : "";
  return <main id="main" className="vibesPage">
    {!embedded && <SiteNav active="tonight" />}
    <div className="outingWrap">
      <div className="outingBar">
        <Link<string> prefetch={false} href={id === "all" && !club ? "/tonight" : allNights}><ChevronLeft size={18} />{id === "all" && !club ? "Vibes" : "Events"}</Link>
        {id !== "new" && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void load()}><RefreshCw size={16} />Refresh</Button>}
      </div>
      <p className="outingHint">Local trial · Use sample details only. Nothing will be sent.</p>
      {error && <p role="alert">{error}</p>}
      {!error && notice && <p role="status">{notice}</p>}
      <fieldset disabled={busy} aria-busy={busy} className="outingStack">
        {id === "new" ? <><h1>Host an event</h1><Editor save={(fields) => void load(fields)} /></>
          : data && "mine" in data ? <Dates home={data} club={club} send={(action) => void load(action)} />
          : data ? <Night event={data} send={(action) => void load(action)} embedded={embedded} />
          : busy && <p role="status">Checking dates…</p>}
      </fieldset>
      {id !== "new" && <Link href="/plan" prefetch={false}>Plan a night with friends</Link>}
    </div>
  </main>;
}
