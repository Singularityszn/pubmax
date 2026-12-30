import Image from "next/image";
import { useState } from "react";
import { AccountAudience } from "./OrganiserAudience";
import { Button } from "@/components/ui/button";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import { formatMoneyPence } from "@/lib/formatGbp";
import { OUTING_ALBUM_LIMIT, OUTING_PHOTO_MAX_BYTES } from "@/lib/outingPhotoLimits";
import { groupPrompt } from "@/lib/hostedGroupPreview";
import type { OutingView } from "@/lib/hostedOutings.server";

type Send = (action: Record<string, unknown>) => void;
type Host = NonNullable<NonNullable<OutingView["activities"]>["host"]>;

function Conversation() {
  const [index, setIndex] = useState(0);
  const question = groupPrompt(index, "show");
  return <details onToggle={(e) => { if (!e.currentTarget.open) setIndex(0); }}>
    <summary>Conversation starters</summary>
    <div className="outingStack">
      <p aria-live="polite">{question}</p>
      <div className="outingButtons">
        <Button variant="secondary" onClick={() => setIndex((old) => groupPrompt(old, "next") ? old + 1 : 0)}>Skip</Button>
        <Button variant="ghost" onClick={(e) => {
          const element = e.currentTarget.closest("details");
          if (element) { element.open = false; element.querySelector("summary")?.focus(); }
        }}>Close</Button>
      </div>
    </div>
  </details>;
}

function Audience({ host, act }: { host: Host; act: Send }) {
  const [input, setInput] = useState("");
  const [reviewed, setReviewed] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const rows = input.trim().split(/\r?\n/).map((line) => {
    const [address, name, permission, source] = line.split("\t").map((cell) => cell.trim());
    return { address, name, permission, source };
  });
  function download() {
    if (!host.contacts) return;
    const url = URL.createObjectURL(new Blob([host.contacts.csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "subscribers.csv";
    a.click();
    URL.revokeObjectURL(url);
  }
  return <details><summary>Subscribers</summary><div className="outingStack">
    <label>Paste spreadsheet rows<textarea rows={4} value={input} onChange={(e) => {
      setInput(e.target.value); setReviewed(null);
    }} /></label>
    <p>Use four columns. Email, name, permission (subscribed or withdrawn) and source. Use sample addresses only.</p>
    <Button variant="secondary" disabled={!input.trim()} onClick={() => { setReviewed(input); act({ type: "preview", rows }); }}>Preview list</Button>
    {reviewed === input && host.preview && <>
      <p>{host.preview.count} subscribers after removing duplicates and opt-outs.</p>
      <pre>{host.preview.csv}</pre>
      <Button onClick={() => act({ type: "import", rows })}>Confirm import</Button>
    </>}
    {host.contacts && <>
      <Button variant="secondary" onClick={download}>Export {host.contacts.count} subscribers</Button>
      <label>Newsletter draft<textarea maxLength={1000} value={draft} onChange={(e) => setDraft(e.target.value)} /></label>
      {draft && <section><h3>Preview for {host.contacts.count} subscribers</h3><p>{draft}</p></section>}
    </>}
  </div></details>;
}

function Album({ act, event, account }: { act: Send; event: OutingView; account: boolean }) {
  const [error, setError] = useState("");
  const { photos, member, albumEnabled } = event.activities!;
  if (!event.owner && (!albumEnabled || (!member && !photos.length))) return null;
  return <details><summary>Photos ({photos.length})</summary>
    <div className="outingStack">
      {event.owner && <Button variant="secondary" onClick={() => {
        if (albumEnabled && photos.length && !window.confirm("Close this album and delete all its photos?")) return;
        act({ type: "album", enabled: !albumEnabled });
      }}>{albumEnabled ? "Close album and delete photos" : "Let guests add photos"}</Button>}
      {member && albumEnabled && account && <p>We delete photos when the album closes, the event is cancelled or 30 days after it ends.</p>}
      {member && albumEnabled && photos.length >= OUTING_ALBUM_LIMIT && <p>This album holds eight photos. Remove one to make room.</p>}
      {member && albumEnabled && photos.length < OUTING_ALBUM_LIMIT && <form className="outingStack" key={event.id + event.date.visibility + photos.length} onSubmit={(e) => {
        e.preventDefault();
        const target = e.currentTarget;
        const form = new FormData(target);
        const file = form.get("image");
        if (!(file instanceof File) || !file.size || file.size > OUTING_PHOTO_MAX_BYTES) { setError("Choose a photo under 2 MB."); return; }
        const reader = new FileReader();
        const identity = readProviderAccountSignal();
        const audience = form.has("share") ? event.date.visibility : "group";
        reader.onload = () => {
          if (target.isConnected && !identity.aborted) act({ type: "photo", image: reader.result, audience });
        };
        reader.onerror = () => setError("Could not open that photo.");
        setError("");
        reader.readAsDataURL(file);
      }}>
        <p>The host and confirmed guests can see your photo. You can remove it at any time.</p>
        <label>Photo for the group<input type="file" required name="image" accept="image/jpeg,image/png,image/webp" /></label>
        <label><input type="checkbox" name="share" /> {account
          ? event.date.visibility === "private"
            ? "Let the host show this photo to anyone signed in with the invitation"
            : "Let the host show this photo to anyone signed in on the public event page"
          : "Let the host share it on the invitation"}</label>
        {error && <p role="alert">{error}</p>}
        <Button type="submit">Add photo</Button>
      </form>}
      {photos.map((p) => <div key={p.id} className="outingStack">
        {p.jpeg ? <Image src={p.jpeg} width={480} height={360} unoptimized alt={"Photo from " + event.date.title} />
          : <p>Photo unavailable. Refresh to try again.</p>}
        {p.published && (p.remove || p.unshare) && <p>Shown on the invitation</p>}
        {p.jpeg && p.publish && <Button variant="secondary" onClick={() => act({ type: "publish", id: p.id })}>Show on invitation</Button>}
        {p.unshare && <Button variant="secondary" onClick={() => act({ type: "unshare", id: p.id })}>Keep in group only</Button>}
        {p.remove && <Button variant="ghost" onClick={() => act({ type: "removePhoto", id: p.id })}>Remove photo</Button>}
      </div>)}
    </div>
  </details>;
}

function Group({ event, act }: { event: OutingView; act: Send }) {
  const { host, member } = event.activities!;
  if (!member || event.ended) return null;
  const names = (id: string) => event.roster?.parties.find((p) => p.id === id)?.names?.[0];
  return <details><summary>Meet a small group</summary><div className="outingStack">
    {host && <form className="outingStack" onSubmit={(e) => {
      e.preventDefault();
      const data = new FormData(e.currentTarget);
      act({ type: "facilities", sheltered: data.has("sheltered"), stepFree: data.has("stepFree"), zeroProof: data.has("zeroProof") });
    }}>
      <h3>What can you confirm?</h3>
      <label><input name="sheltered" type="checkbox" defaultChecked={host.facilities.sheltered} /> Indoors</label>
      <label><input name="stepFree" type="checkbox" defaultChecked={host.facilities.stepFree} /> Step-free</label>
      <label><input name="zeroProof" type="checkbox" defaultChecked={host.facilities.zeroProof} /> Alcohol-free options</label>
      <Button variant="secondary" type="submit">Update facilities</Button>
    </form>}
    {!member.optedIn ? <form className="outingStack" onSubmit={(e) => {
      e.preventDefault();
      const data = new FormData(e.currentTarget);
      act({ type: "optIn", interests: data.getAll("interest"), excluded: [], accessibilityRequired: data.has("stepFree"),
        weatherShelterRequired: data.has("sheltered"), zeroProof: data.has("zeroProof") });
    }}>
      <p>Skip any question. Answers stay private to this event. We share first names with the group once everyone accepts.</p>
      <h3>What do you fancy?</h3>
      {["Walks", "Music", "Food", "Games"].map((interest) => <label key={interest}><input type="checkbox" name="interest" value={interest} /> {interest}</label>)}
      <h3>What do you need?</h3>
      <label><input name="stepFree" type="checkbox" /> Step-free access</label>
      <label><input name="zeroProof" type="checkbox" /> Alcohol-free options</label>
      <label><input name="sheltered" type="checkbox" /> Somewhere indoors</label>
      <Button type="submit">Include me in a group</Button>
    </form> : <>
      <p>{member.together.length ? "You’re meeting " + member.together.join(", ") + "."
        : member.review?.kind === "accepted" ? "Waiting for the others."
        : member.review ? "You have a group invitation." : "No group yet. You can still go to the event."}</p>
      {member.review?.kind === "offered" && <>
        <p>Invitation expires at {new Date(member.review.until).toLocaleTimeString("en-GB", { timeZone: "Europe/London" })}.</p>
        <Button onClick={() => act({ type: "accept", id: member.review?.offerId })}>Accept group invitation</Button>
        <Button variant="secondary" onClick={() => act({ type: "decline", id: member.review?.offerId })}>Decline group invitation</Button>
      </>}
      <Button variant="ghost" onClick={() => act({ type: "optOut" })}>Leave matching and clear answers</Button>
    </>}
    {host && (host.candidates.length ? <>
      <p>Suggested group · {host.candidates.map(names).join(", ")}</p>
      <Button onClick={() => act({ type: "offer", candidates: host.candidates })}>Offer group invitations</Button>
    </> : <p>{host.offered ? "Invitations offered" : "No suitable group yet."}</p>)}
  </div></details>;
}

function GroupPot({ event, act }: { event: OutingView; act: Send }) {
  const pot = event.activities?.member?.voluntary;
  if (!pot) return null;
  const { totals, entry, suggestion, volunteers } = pot;
  const host = event.activities?.host;
  return <details><summary>Optional group pot</summary><div className="outingStack">
    <p aria-live="polite">{formatMoneyPence(totals.confirmedPence)} confirmed of {formatMoneyPence(pot.targetPence)}.{" "}
      {totals.excessPence ? formatMoneyPence(totals.excessPence) + " over the target."
        : totals.remainingPence ? formatMoneyPence(totals.remainingPence) + " left." : "Target reached."}</p>
    <p>Your place is free. PUBMAXX doesn’t take payments.</p>
    {host ? host.payments.map(p => <Button key={p.id} variant="secondary"
      onClick={() => act({ type: "confirmPayment", id: p.id, amountPence: p.amountPence })}>
      Confirm {formatMoneyPence(p.amountPence)} from {event.roster?.parties.find(r => r.id === p.member)?.names?.[0]}
    </Button>) : entry?.state === "confirmed" ? <p>The host confirmed your contribution of {formatMoneyPence(entry.amountPence)}.</p> : <>
      {suggestion !== undefined && <p>{volunteers === 1 ? "You’re the only volunteer so far." : volunteers + " volunteers."}{" "}
        Your suggested share is {formatMoneyPence(suggestion)}.</p>}
      {entry?.state === "reported" ? <p>Awaiting confirmation · {formatMoneyPence(entry.amountPence)}.</p> : <>
        {!entry && totals.remainingPence > 0 &&
          <Button variant="secondary" onClick={() => act({ type: "volunteer" })}>Include me in the split</Button>}
        <form className="outingStack" onSubmit={(e) => {
          e.preventDefault();
          act({ type: "reportPayment", amountPence: Math.round(Number(new FormData(e.currentTarget).get("amount")) * 100) });
        }}>
          <label>Amount you gave the host (£)<input name="amount" inputMode="decimal" type="number" required min={0.01} step="0.01" max={10000} /></label>
          <p>Only the host sees your report. The group sees the total.</p>
          <Button type="submit">Tell the host</Button>
        </form>
      </>}
      {entry && <Button variant="ghost" onClick={() => act({ type: "withdrawContribution", id: entry.id })}>
        {entry.state === "reported" ? "Withdraw report" : "Leave the split"}
      </Button>}
    </>}
  </div></details>;
}

export default function OutingActivities({ event, send, account }: { event: OutingView; send: Send; account: boolean }) {
  if (!event.activities) return null;
  const { host, member } = event.activities;
  const act: Send = (input) => send({ type: "activity", input });
  return <>
    <Group event={event} act={act} />
    {member && !event.ended && <Conversation />}
    <Album event={event} act={act} account={account} />
    <GroupPot event={event} act={act} />
    {member && event.ended && <section className="outingStack">
      <h2>What could be better?</h2>
      <p>Choose one theme to include in an anonymous group summary.</p>
      <div className="outingButtons">{(["timing", "place", "group"] as const).map((theme) => <Button key={theme}
        variant={theme === member.feedback ? "primary" : "secondary"} aria-pressed={theme === member.feedback}
        onClick={() => act({ type: "feedback", theme, consented: true })}>{theme}</Button>)}</div>
      {member.feedback && <Button variant="ghost" onClick={() => act({ type: "withdrawFeedback" })}>Withdraw feedback</Button>}
      {host && <p>{host.feedback ? Object.entries(host.feedback).map(([theme, n]) => theme + " · " + n).join(", ") : "Too few replies to share a group summary."}</p>}
    </section>}
    {host && (account ? <AccountAudience key={event.id} id={event.id} /> : <Audience host={host} act={act} />)}
  </>;
}
