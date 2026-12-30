import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import QrCode from "@/components/ui/qr-code";
import type { OutingView } from "@/lib/hostedOutings.server";

type Props = { event: OutingView; send: (action: Record<string, unknown>) => void };

const labels: Record<string, string> = {
  pending: "Waiting for the host", confirmed: "Place confirmed", waiting: "On the waiting list",
  expired: "Offer expired", offered: "A place has opened up", declined: "Request declined", cancelled: "Place cancelled",
};

function websiteLink(url: string, title: string) {
  const link = document.createElement("a");
  link.href = url;
  link.rel = "noreferrer";
  link.textContent = "Register for " + title + " on PUBMAXX";
  return link.outerHTML;
}

export function CopyLink({ path, label, websiteTitle }: { path: string; label: string; websiteTitle?: string }) {
  const [failed, setFailed] = useState("");
  const [copied, setCopied] = useState(false);
  return <>
    <Button variant="secondary" type="button" onClick={async () => {
      const url = new URL(path, location.origin).href;
      const text = websiteTitle ? websiteLink(url, websiteTitle) : url;
      try { await navigator.clipboard.writeText(text); setFailed(""); setCopied(true); }
      catch { setFailed(text); setCopied(false); }
    }}>{copied ? websiteTitle ? "Code copied" : "Link copied" : label}</Button>
    {failed && <input readOnly aria-label={label} value={failed} onFocus={(e) => e.target.select()} />}
  </>;
}

function PubTable({ event, send }: Props) {
  const { table, edit } = event;
  if (!table || !edit) return null;
  const act = (type: string) => send({ type: "table", command: { type, revision: table.revision } });
  const status = {
    unrequested: "No request yet", sent: "Waiting for the pub", held: "Places held. The pub still needs to confirm.",
    accepted: table.secured ? "Table confirmed" : "Table unavailable", pending: "Waiting for the pub",
    declined: "The pub declined", expired: "Request expired", cancelled: "Table cancelled",
  }[table.status];
  const open = ["sent", "held", "accepted"].includes(table.status);
  return <section className="outingStack">
    <h2>{table.pub ?? "Table requests unavailable"}</h2>
    <p>{status}{table.secured && ` · ${table.areaName} · ${table.size} places`}</p>
    {table.pub && <p className="outingHint">Guests see the pub and meeting point one hour before the start.</p>}
    {!open && table.canRequest && table.status !== "expired" && !event.ended && <>
      <p>The pub sees your times and group size. Without a finish time, the request covers four hours.</p>
      <Button type="button" onClick={() => act("request")}>Ask for {edit.capacity} places</Button>
    </>}
    {open && <Button variant="secondary" onClick={() => {
      if (window.confirm("Cancel this request and release any places the pub is holding?")) act("withdraw");
    }}>Cancel table request</Button>}
    {!open && table.bookingLink && <a href={table.bookingLink} target="_blank" rel="noopener noreferrer">Book on the pub’s website</a>}
  </section>;
}

function TrialTable({ event, send }: Props) {
  const { table, edit } = event;
  if (!table || !edit) return null;
  const areaName = table.areas.find((area) => area.id === table.area)?.name;
  const act = (type: string) => send({ type: "table", command: { type, revision: table.revision } });
  const labels = {
    unrequested: "No request yet", pending: "Awaiting delivery", sent: "Awaiting venue reply", held: "Held for review",
    accepted: table.secured ? "Table confirmed in this trial" : "Table unavailable",
    declined: "Venue declined", cancelled: "Table cancelled", expired: "Request expired",
  };
  return <details><summary>Table trial · {labels[table.status]}</summary><div className="outingStack">
    <p>This is a practice venue. No pub will receive a request.</p>
    {table.status === "unrequested" ? <Button onClick={() => send({ type: "table", command: { type: "request" } })}>
      Request a table for {table.size}
    </Button> : ["sent", "held", "accepted"].includes(table.status) && <>
      <h3>Simulate the venue reply</h3>
      <p>{areaName ? `${areaName} · ` : ""}{table.size} places</p>
      <form key={table.revision} className="outingStack" onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        send({ type: "table", command: { type: "hold", revision: table.revision,
          areaId: data.get("area"), partySize: Number(data.get("size")) } });
      }}>
        <label>Area<select name="area" defaultValue={table.area ?? undefined}>
          {table.areas.map((area) => <option key={area.id} value={area.id}>{area.name} · {area.free} free</option>)}
        </select></label>
        <label>Seats<input type="number" name="size" required min={6} max={edit.capacity} defaultValue={table.size} /></label>
        <Button variant="secondary" type="submit">{table.area ? "Change hold" : "Hold places"}</Button>
      </form>
      {table.status === "held" && <Button onClick={() => act("accepted")}>Confirm table</Button>}
      {table.status !== "accepted" && <Button variant="ghost" onClick={() => act("declined")}>Decline request</Button>}
      <Button variant="danger" onClick={() => act("cancelled")}>Cancel table</Button>
    </>}
  </div></details>;
}

export function HostTools({ event, send, account }: Props & { account: boolean }) {
  const { roster, date, invitation, owner } = event;
  if (!roster) return null;
  const { confirmed, remaining, offered, arrived } = roster.totals;
  const link = "/tonight?gather=" + event.id;
  const parties = roster.parties.filter((person) => !person.owner);
  return <section className="outingStack">
    {owner && <div className="outingButtons" key={invitation}>
      <CopyLink path={link + (date.visibility === "private" ? "#invitation=" + invitation : "#via=invite")} label="Copy invitation" />
    </div>}
    {event.table && (account ? <PubTable event={event} send={send} /> : <TrialTable event={event} send={send} />)}
    <h2>Guest list</h2>
    {event.awaitingTable ? <p>Guest places are on hold until the pub confirms.</p>
      : <p>{confirmed} confirmed · {remaining} free · {offered} offered · {arrived} checked in</p>}
    {!!parties.length && <ul>{parties.map((person) => {
      const act = (type: string, enabled?: boolean) => send({ type, id: person.id, enabled });
      return <li key={person.id}>
        <strong>{person.names?.join(", ")}</strong>
        <p>{event.awaitingTable && person.status === "confirmed" ? "Waiting for a table" : labels[person.status]}{person.problem ? " · " + person.problem.replace("_", " ") : ""}
          {person.cohost ? " · Co-host" : ""}{person.staff ? " · Door staff" : ""}</p>
        {person.answer !== undefined && <p>{event.question} {person.answer ? "Yes" : "No"}</p>}
        <div className="outingButtons">
          {person.status === "pending" && <>
            {person.size <= remaining || person.standby
              ? <Button onClick={() => act("approve")}>{person.size > remaining ? "Offer waiting list" : "Approve"}</Button>
              : <p>This party needs more places. They haven’t asked to wait.</p>}
            <Button variant="secondary" onClick={() => act("reject")}>Decline</Button>
          </>}
          {person.status === "confirmed" && <>
            {owner && <>
              <Button size="sm" variant="secondary" onClick={() => act("cohost", !person.cohost)}>{person.cohost ? "Remove co-host" : "Make co-host"}</Button>
              <Button size="sm" variant="secondary" onClick={() => act("staff", !person.staff)}>{person.staff ? "Remove door access" : "Give door access"}</Button>
              {account && <Button size="sm" variant="ghost" onClick={() => {
                if (window.confirm("Invite this person to share their public dates on your calendar? They can accept on your calendar page.")) {
                  send({ type: "publisher", member: person.id, club: event.club });
                }
              }}>Invite to calendar</Button>}
            </>}
            {!person.cohost && <>
              <Button size="sm" variant="secondary" onClick={() => act("absent")}>Mark absent</Button>
              <Button size="sm" variant="ghost" onClick={() => act("release")}>Release places</Button>
            </>}
          </>}
        </div>
      </li>;
    })}</ul>}
    <details><summary>Invitations and attendance</summary><div className="outingStack">
      {roster.sources && <>
        <p>Active replies by first source. We count each party once. Page views are unavailable.</p>
        {roster.sources.map(row => <div key={row.source}>
          <strong>{row.source === "link" ? "Invitation" : row.source === "embed" ? "Registration link" : "Event page"}</strong>
          <p>{row.replies === 1 ? "1 reply" : `${row.replies} replies`} · {row.confirmed} confirmed · {row.arrivals} checked in · {row.returning} returning</p>
        </div>)}
        <p>Returning guests checked in with their own code at this event and an earlier one still on file.</p>
      </>}
      {owner && date.visibility === "public" && <div className="outingStack">
        <Button variant="secondary" onClick={() => send({ type: "registration", enabled: !event.integration })}>
          {event.integration ? "Revoke registration link" : "Create registration link"}
        </Button>
        {event.integration && <>
          <CopyLink path={link + "&registration=1#registration=" + event.integration.key} label="Copy registration link" />
          <p>Paste this HTML into your website. Guests register on PUBMAXX. Your site receives no guest details.</p>
          <CopyLink path={link + "&registration=1#registration=" + event.integration.key} label="Copy website link code" websiteTitle={date.title} />
          {event.integration.delivery && <>
            <p>Latest reply · {event.integration.delivery.status} · party of {event.integration.delivery.size}</p>
            <Button variant="ghost" onClick={() => send({ type: "acknowledge",
              reference: event.integration?.delivery?.reference, revision: event.integration?.delivery?.revision })}>Acknowledge update</Button>
          </>}
        </>}
      </div>}
      <ReminderControls event={event} send={send} />
      <p>{parties.filter((p) => p.reminded).length} guests have a current reminder.</p>
      {owner && date.visibility === "private" && <Button variant="ghost" onClick={() => {
        if (window.confirm("Replace the link? Everyone using the old one will need a new invitation.")) send({ type: "rotate" });
      }}>Replace invitation link</Button>}
      {owner && <Button variant="danger" onClick={() => {
        if (window.confirm("Cancel this date for everyone?")) send({ type: "cancel" });
      }}>Cancel this date</Button>}
    </div></details>
  </section>;
}

function ReminderControls({ event, send }: Props) {
  const { date, roster } = event;
  if (!roster || roster.minutesUntilStart <= 0) return null;
  const revision = date.revision;
  return <>
    <h3>In-app reminders</h3>
    <p>{roster.eligible === 1 ? "One confirmed party needs a reminder." : roster.eligible
      ? `${roster.eligible} confirmed parties need a reminder.` : "No one currently needs a reminder."}</p>
    <Button variant="ghost" onClick={() => send({ type: "read" })}>Refresh reminder list</Button>
    {roster.scheduled ? <>
      <p>Scheduled for {new Date(roster.scheduled).toLocaleString("en-GB", { timeZone: "Europe/London" })} London time. Editing the event cancels this reminder.</p>
      <Button variant="secondary" onClick={() => send({ type: "unschedule", revision })}>Cancel reminder</Button>
    </> : <div className="outingButtons">
      {[60, 1440].filter(minutes => roster.minutesUntilStart > minutes).map(minutes =>
        <Button key={minutes} variant="secondary" onClick={() => send({ type: "schedule", minutes, revision })}>
          {minutes === 60 ? "One hour before" : "One day before"}
        </Button>)}
      <Button variant="secondary" disabled={!roster.eligible} onClick={() => send({ type: "remind" })}>Post an in-app reminder</Button>
    </div>}
  </>;
}

function Register({ event, send, embedded }: Props & { embedded: boolean }) {
  const [size, setSize] = useState(event.names.length || 1);
  return <form className="outingStack" onSubmit={(e) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const answer = data.get("answer");
    send({ type: "register", names: data.getAll("name"), standby: data.has("standby"),
      source: embedded ? undefined : /invitation=|via=invite/.test(location.hash) ? "link" : "page",
      revision: embedded ? event.registrationRevision : undefined,
      answer: answer ? answer === "yes" : undefined });
  }}>
    <p>The host and co-hosts can see your party’s names and your answer.</p>
    <label>How many people?<select value={size} onChange={(e) => setSize(Number(e.target.value))}>
      {Array.from({ length: event.maxParty }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
    </select></label>
    {Array.from({ length: size }, (_, i) => <label key={i}>{i ? "Guest " + (i + 1) : "Your name"}
      <input name="name" required maxLength={32} defaultValue={event.names[i]} /></label>)}
    {event.question && <label>{event.question}<select name="answer" defaultValue={event.answer === undefined ? "" : event.answer ? "yes" : "no"}>
      <option value="">Skip</option><option value="yes">Yes</option><option value="no">No</option>
    </select></label>}
    <label><input name="standby" type="checkbox" /> Join the waiting list if full</label>
    {size > event.names.length && event.me?.status === "confirmed" && <p>A bigger party needs fresh approval. You’ll give up your current places.</p>}
    <Button type="submit" size="large">{event.me ? "Update party" : "Ask to join"}</Button>
  </form>;
}

export function GuestTools({ event, send, embedded }: Props & { embedded: boolean }) {
  const { me, date, scan } = event;
  if (event.ended) return <h2>This event has ended.</h2>;
  if (event.awaitingTable) return null;
  if (!me) return <><p>The host confirms your place before you see the meeting point.</p><Register event={event} send={send} embedded={embedded} /></>;
  if (embedded) return <><h2>{labels[me.status]}</h2>
    <Link href={`/tonight?gather=${event.id}`} prefetch={false}>View your reply on the event</Link></>;
  return <section className="outingStack">
    {!event.owner && <h2>{labels[me.status]}</h2>}
    {me.hostLate && <p>Your host is running late.</p>}
    {me.help && <p>Contact the host in the chat where you got this invitation.</p>}
    {me.offer && <>
      <p>Reply by {new Date(me.offer.expiresAt).toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit", timeZone: "Europe/London" })} London time.</p>
      <Button onClick={() => send({ type: "accept", offerId: me.offer?.id })}>Take the places</Button>
      <Button variant="secondary" onClick={() => send({ type: "decline", offerId: me.offer?.id })}>Pass</Button>
    </>}
    {scan && <details><summary>Check in guests</summary>
      <form className="outingStack" onSubmit={(e) => {
        e.preventDefault();
        send({ type: "scan", start: date.start, code: new FormData(e.currentTarget).get("code") });
      }}>
        <label>Entry code<input name="code" required autoComplete="off" /></label><Button type="submit">Check in</Button>
      </form>
    </details>}
    {!!me.codes.length && <details><summary>Your entry {me.codes.length === 1 ? "code" : "codes"}</summary>
      {me.codes.map((code, i) => <div className="outingStack" key={code}>
        <strong>{event.names[i]}</strong><QrCode className="outingCode" url={code} label="Entry code" /><code>{code}</code>
      </div>)}
    </details>}
    {me.status === "confirmed" && <div className="outingButtons">
      <Button variant="secondary" onClick={() => send({ type: "report", problem: "running_late" })}>Running late</Button>
      {!event.owner && <>
        <Button variant="secondary" onClick={() => send({ type: "report", problem: "lost" })}>I’m lost</Button>
        <Button variant="ghost" onClick={() => send({ type: event.reminder ? "unfollow" : "follow" })}>
          {event.reminder ? "Stop reminders" : "Show reminders here"}
        </Button>
      </>}
    </div>}
    {!event.roster && !me.locked && (me.status === "confirmed" || me.status === "pending") && <details><summary>Change party</summary>
      <Register event={event} send={send} embedded={embedded} />
    </details>}
    {!event.roster && !me.locked && ["confirmed", "pending", "waiting"].includes(me.status) && <Button variant="ghost" onClick={() => {
      if (window.confirm("Give up your places?")) send({ type: "withdraw" });
    }}>Withdraw</Button>}
  </section>;
}
