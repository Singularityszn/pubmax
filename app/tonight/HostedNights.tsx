"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, Plus, RefreshCw } from "lucide-react";
import SiteNav from "@/components/nav/SiteNav";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/auth/authContext";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { authedActionFetch } from "@/lib/authedFetch";
import { signInPageHref } from "@/lib/arrivalWelcome";
import { safeSessionStorage, safeStorageGet, safeStorageRemove } from "@/lib/safeStorage";
import type { OutingHome, OutingView } from "@/lib/hostedOutings.server";
import { venueMapUrl } from "@/lib/venueMapUrl";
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

type Partners = { id: string; name: string }[];

function Editor({ current, save, account, partners = [] }: {
  current?: OutingView; save: (fields: Fields) => void; account: boolean; partners?: Partners;
}) {
  const edit = current?.edit;
  const [venue, setVenue] = useState(edit?.tableVenue ?? "");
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
      table: edit?.table ?? (account ? !!venue : data.has("table")), ...(venue && { tableVenue: venue }),
      targetPence: edit?.targetPence ?? Math.round(Number(field("target")) * 100), question: edit?.question ?? field("question"),
    });
  }}>
    <label>Event name<input name="title" maxLength={80} required defaultValue={edit?.title} placeholder="Sunday stroll" /></label>
    {!edit && <>
      <label>Host or club<input name="organiser" maxLength={80} required /></label>
      <label>What’s on<select name="format">{["Walk", "Coffee", "Dinner", "Activity", "Crawl"].map((s) =>
        <option key={s} value={s.toLowerCase()}>{s}</option>)}</select></label>
    </>}
    {account && !!partners.length && (!edit || edit.table) && <>
      <label>Ask a pub for a table<select value={venue} required={!!edit} onChange={e => setVenue(e.target.value)}>
        {!edit && <option value="">No table request</option>}
        {edit && !partners.some(p => p.id === venue) && <option value={venue}>Pub unavailable</option>}
        {partners.map(pub => <option key={pub.id} value={pub.id}>{pub.name}</option>)}
      </select></label>
      {venue && <p className="outingHint">{edit
        ? "Changing the pub, meeting point or times releases your table. Ask the pub again after saving."
        : "Choose at least six places. Send the request after creating your event. Guests can join once the pub accepts."}</p>}
    </>}
    <label>{venue ? "Where to meet inside the pub" : "Meeting point for confirmed guests"}<input name="meeting" required maxLength={80} defaultValue={edit?.meetingPoint} /></label>
    <label>Start in London<input name="start" type="datetime-local" required defaultValue={start ?? ""} /></label>
    <label>Finish, if known<input name="finish" type="datetime-local" defaultValue={finish ?? ""} /></label>
    {!edit && <div className="outingPair">
      <label>Places, including you<input name="capacity" type="number" min={venue ? 6 : 4} max={20} defaultValue={8} required /></label>
      <label>Weekly dates<input name="weeks" type="number" min={1} max={12} defaultValue={1} required /></label>
    </div>}
    <details><summary>More details</summary><div className="outingStack">
      <label>Pub afterwards<input name="after" maxLength={120} defaultValue={edit?.after} /></label>
      <label>Wet weather plan<input name="fallback" maxLength={120} defaultValue={edit?.fallback} /></label>
      {!edit && <>
        <label>Optional yes or no question<input name="question" maxLength={120} /></label>
        <label>Voluntary group pot (£)<input name="target" inputMode="decimal" type="number" step=".01" min={0} max={10000} /></label>
        <p>Leave blank for no pot. Guests can share costs outside PubMax. Joining is always free.</p>
        {!account && <label><input name="table" type="checkbox" /> Try a table request for 6 or more. Guests see the place an hour before.</label>}
      </>}
    </div></details>
    <label><input type="checkbox" name="public" defaultChecked={edit?.visibility === "public"} /> List this on my public calendar</label>
    <label><input type="checkbox" name="names" defaultChecked={!!edit && !edit.hideGuests} /> Show names to confirmed guests</label>
    <Button type="submit" size="large">{edit ? "Save this date" : "Create event"}</Button>
  </form>;
}

function Dates({ home, club, send, visitor }: { home: OutingHome; club?: string; send: Send; visitor: boolean }) {
  const feed = "/api/vibes/nights?calendar=" + encodeURIComponent(club ?? "");
  const dates = (entries: OutingHome["mine"]) => entries.map((entry) => <li key={entry.id}>
    <Link href={`/tonight?gather=${entry.id}`} prefetch={false}>
      <strong>{entry.title}</strong><span>{entry.cancelled ? "Cancelled · " : ""}{when.format(Date.parse(entry.start))} · {entry.organiser}</span>
    </Link>
  </li>);
  const shared = home.publicDates.filter((d) => !home.mine.some(({ id }) => d.id === id));
  return <>
    <h1>{club ? [...home.publicDates, ...home.past ?? []].find(d => d.club === club)?.organiser ?? "Club calendar" : "Events"}</h1>
    {!club && <Button asChild size="large"><Link href="/tonight?gather=new"><Plus size={18} />Host an event</Link></Button>}
    {!!home.mine.length && <section><h2>Your dates</h2><ul>{dates(home.mine)}</ul></section>}
    <section><h2>Coming up</h2>{shared.length ? <ul>{dates(shared)}</ul> : <p>No public dates coming up.</p>}</section>
    {!!home.past?.length && <section><h2>Recent events</h2><ul>{dates(home.past)}</ul></section>}
    {club && home.canFollow && <section className="outingStack">
      <a href={feed} download="events.ics">Download public calendar</a>
      <CopyLink path={allNights + "&club=" + club} label="Copy calendar link" />
      {visitor ? <Link<string> href={signInPageHref(allNights + "&club=" + club)}>Sign in to follow</Link>
        : <Button variant="secondary" onClick={() => send({ type: "subscription", enabled: !home.subscription })}>
        {home.subscription ? "Stop following" : "Follow this calendar"}
      </Button>}
      {home.publishing != null && <>
        <h2>Share your public dates</h2>
        <p>The organiser invited you to list your public events here. Private dates and guest lists stay separate.</p>
        <Button onClick={() => send({ type: "publish", enabled: !home.publishing })}>
          {home.publishing ? "Stop sharing my events" : "Share my public events"}
        </Button>
      </>}
      {!!home.publishers?.length && <section>
        <h2>Other organisers</h2>
        <ul>{home.publishers.map(person => <li key={person.id}>
          <p>{person.name || "Organiser"} · {person.enabled ? "Sharing public dates" : "Invited"}</p>
          <Button variant="ghost" onClick={() => send({ type: "revokePublisher", publisher: person.id })}>
            Remove organiser
          </Button>
        </li>)}</ul>
      </section>}
      {home.subscription && <>
        <p>Subscribe in your calendar app to see changed and cancelled dates. Stopping revokes this link.</p>
        <CopyLink path={feed + "&subscription=" + home.subscription} label="Copy subscription link" />
      </>}
    </section>}
  </>;
}

function Night({ event, send, embedded, account }: { event: OutingView; send: Send; embedded: boolean; account: boolean }) {
  const { date, details } = event;
  const [editing, setEditing] = useState(false);
  const [revision, setRevision] = useState(date.revision);
  if (editing && revision === date.revision && !date.cancelled && event.edit) return <>
    <h1>Change this date</h1>
    <Editor current={event} account={account} partners={event.table?.partners} save={(edit) => send({ type: "edit", edit, revision })} />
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
      {event.awaitingTable && !event.owner && <p role="status">No table confirmed. Check with the host before travelling.</p>}
      {details && <section className="outingPlace">
        {event.reveal?.status === "revealed" && event.reveal.pub && <>
          <h2>{event.reveal.pub}</h2>
          <p>{event.reveal.area} · <Link<string> prefetch={false} href={venueMapUrl(event.reveal.venueId)}>Show on map</Link></p>
        </>}
        <h2>{details.meetingPoint}</h2>
        {details.after && <p>Afterwards · {details.after}</p>}{details.fallback && <p>If it rains · {details.fallback}</p>}
        {event.displayed.names && <p>Coming along · {event.displayed.names.join(", ")}</p>}
      </section>}
      {event.owner && !embedded && <Button variant="secondary" onClick={() => {
        setRevision(date.revision); setEditing(true);
      }}>Edit this date</Button>}
      {!embedded && event.roster && <HostTools event={event} send={send} account={account} />}
      <GuestTools event={event} send={send} embedded={embedded} />
      {!embedded && <OutingActivities event={event} send={send} account={account} />}
    </>}
    {account && !embedded && event.me && (!event.owner || event.ended || date.cancelled) &&
      <Button variant="ghost" onClick={() => {
        const message = event.owner ? "Delete this date and its guest list for everyone?"
          : "Delete your party, answers and attendance for this date? Your entry codes will stop working.";
        if (window.confirm(message)) send({ type: "forget" });
      }}>{event.owner ? "Delete this event" : "Delete my registration"}</Button>}
  </>;
}

type Props = { id: string; club?: string; embedded: boolean; account: boolean; partners?: Partners };
const pendingLink = "pubmax:outing-sign-in";
const privateFragment = /^#(?:invitation|registration)=[a-f0-9-]{36}$/;
function holdInvitation() {
  const storage = safeSessionStorage();
  safeStorageRemove(storage, pendingLink);
  if (!privateFragment.test(location.hash)) return;
  try {
    storage?.setItem(pendingLink, JSON.stringify({ path: location.search, fragment: location.hash, expires: Date.now() + 600_000 }));
  } catch { /* A blocked tab can reopen the original link after signing in. */ }
}

function resumeInvitation() {
  const storage = safeSessionStorage();
  const raw = safeStorageGet(storage, pendingLink);
  if (!raw) return;
  safeStorageRemove(storage, pendingLink);
  try {
    const saved = JSON.parse(raw);
    if (!location.hash && saved?.path === location.search && saved.expires > Date.now() && privateFragment.test(saved.fragment)) {
      history.replaceState(history.state, "", location.pathname + location.search + saved.fragment);
    }
  } catch { /* Ignore malformed or expired returns. */ }
}

export default function HostedNights(props: Props) {
  const { user } = useAuth();
  const viewer = useViewerSession();
  if (!props.account) return <OutingScreen {...props} />;
  if (viewer.signedIn && user) return <OutingScreen key={user.id} {...props} />;
  if (viewer.signedOut && props.id === "all" && props.club) return <OutingScreen {...props} visitor />;
  const query = new URLSearchParams({ gather: props.id });
  if (props.club) query.set("club", props.club);
  if (props.embedded) query.set("registration", "1");
  return <main id="main" className="outingWrap outingStack">
    <Link href="/tonight">Back to Vibes</Link>
    {viewer.signedOut ? <>
      <h1>{props.id === "new" ? "Host an event" : "Your events"}</h1>
      <p>Sign in to manage your guest list or find your place on another device.</p>
      <Button asChild><Link<string> href={signInPageHref("/tonight?" + query)} prefetch={false} onClick={holdInvitation}>Sign in to continue</Link></Button>
    </> : <p role="status">Checking your account…</p>}
  </main>;
}

function OutingScreen({ id, club, embedded, account, partners, visitor = false }: Props & { visitor?: boolean }) {
  const router = useRouter();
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
      : action.type === "publisher" ? { kind: action.type, id, member: action.member, club: action.club }
      : id === "all" && action.type === "revokePublisher" ? { kind: action.type, club, publisher: action.publisher }
      : id === "all" && (action.type === "subscription" || action.type === "publish")
        ? { kind: action.type, club, enabled: action.enabled }
      : id === "all" ? { kind: "home", club }
      : embedded ? { kind: "registration", id, key: fragment.get("registration"), action }
      : { kind: "event", id, invitation, action };
    try {
      const init = {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: controller.signal,
      };
      const response = account && !visitor
        ? await authedActionFetch("/api/vibes/nights", init, { requiresIdentity: true })
        : await fetch("/api/vibes/nights", init);
      const answer = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok) {
        setError(answer.error ?? "Could not load the event.");
        if (action.type === "read" || [401, 403, 404, 409].includes(response.status)) setData(null);
      } else if (answer.removed) location.replace(allNights);
      else if (answer.calendar) router.push(`/tonight?gather=all&club=${encodeURIComponent(answer.calendar)}`);
      else if (id === "new") location.replace("/tonight?gather=" + encodeURIComponent(answer.id));
      else setData(answer);
    } catch {
      if (!controller.signal.aborted) {
        if (action.type === "table" || action.type === "read") setData(null);
        setError("Could not reach the event. Refresh to check the latest details.");
      }
    } finally {
      if (request.current === controller) { request.current = null; setBusy(false); }
    }
  }, [id, club, embedded, account, visitor, router]);
  useEffect(() => {
    if (id === "new") return () => { request.current?.abort(); request.current = null; };
    if (account && !visitor) resumeInvitation();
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
  }, [id, load, account, visitor]);
  const revealAt = data && "reveal" in data && data.reveal?.status === "scheduled" ? data.reveal.revealAt : null;
  useEffect(() => {
    if (!revealAt || busy) return;
    const delay = revealAt - Date.now();
    if (delay <= 0 || delay > 2147483647) return;
    const timer = window.setTimeout(() => { if (!document.hidden) void load(); }, delay);
    return () => window.clearTimeout(timer);
  }, [revealAt, busy, load]);
  const notice = data && "result" in data ? notices[data.result] : "";
  return <main id="main" className="vibesPage">
    {!embedded && <SiteNav active="tonight" />}
    <div className="outingWrap">
      <div className="outingBar">
        <Link<string> prefetch={false} href={id === "all" && !club ? "/tonight" : allNights}><ChevronLeft size={18} />{id === "all" && !club ? "Vibes" : "Events"}</Link>
        {id !== "new" && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void load()}><RefreshCw size={16} />Refresh</Button>}
      </div>
      {!visitor && <p className="outingHint">{account
        ? "We delete registrations 30 days after the event ends or is cancelled. You can delete yours sooner."
        : "Local trial · Use sample details only. Nothing will be sent."}</p>}
      {error && <p role="alert">{error}</p>}
      {!error && notice && <p role="status">{notice}</p>}
      <fieldset disabled={busy} aria-busy={busy} className="outingStack">
        {id === "new" ? <><h1>Host an event</h1><Editor account={account} partners={partners} save={(fields) => void load(fields)} /></>
          : data && "mine" in data ? <Dates home={data} club={club} visitor={visitor} send={(action) => void load(action)} />
          : data ? <Night event={data} send={(action) => void load(action)} embedded={embedded} account={account} />
          : busy && <p role="status">Checking dates…</p>}
      </fieldset>
      {id !== "new" && <Link href="/plan" prefetch={false}>Plan a night with friends</Link>}
    </div>
  </main>;
}
