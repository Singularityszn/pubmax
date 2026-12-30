"use client";

import { useState } from "react";

import { useBusinessRead } from "@/components/business/useBusinessRead";
import { lazyPanel } from "@/components/map/lazyPanel";
import { Button } from "@/components/ui/button";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { authedActionFetch } from "@/lib/authedFetch";
import type { BusinessPub } from "@/lib/businessPubs";
import { STAFF_ROLES, type Shift, type StaffAction, type StaffMember, type StaffRole } from "@/lib/pubStaff";
import { discardBody } from "@/lib/responseBody";

const ShiftWork = lazyPanel(() => import("@/components/business/ShiftWork"), "Your shift did not load.", <p role="status">Opening your shift…</p>);

function useChange(refresh: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(venueId: string, next: StaffAction) {
    if (busy) return false;
    setBusy(true);
    setError("");
    const fallback = "We could not confirm that change. Check the list and try again.";
    try {
      const response = await authedActionFetch("/api/business/pubs", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ venueId, ...next }),
      }, { requiresIdentity: true });
      if (response.ok) discardBody(response);
      else setError(errorMessageFrom(await response.json().catch(() => ({})), fallback));
      return response.ok;
    } catch {
      setError(fallback);
      return false;
    } finally {
      setBusy(false);
      refresh();
    }
  }
  return { busy, error, save };
}

function Remove({ label, name, busy, onRemove }: { label: string; name: string; busy: boolean; onRemove: () => void }) {
  const [asking, setAsking] = useState(false);
  return asking ? (
    <div className="businessActions">
      <Button type="button" variant="secondary" disabled={busy} onClick={() => { setAsking(false); onRemove(); }}>{label} now</Button>
      <Button type="button" variant="ghost" onClick={() => setAsking(false)}>Cancel</Button>
    </div>
  ) : <button type="button" className="businessLink" aria-label={`${label} · ${name}`} disabled={busy} onClick={() => setAsking(true)}>{label}</button>;
}

const duties = (role: StaffRole) => role === "manager" ? "Serve tabs and count stock." : "Serve tabs only.";

function StaffList({ pub, onClose }: { pub: BusinessPub; onClose: () => void }) {
  const { data, refresh, failed } = useBusinessRead<{ members: StaffMember[] | null }>(`/api/business/pubs?staff=${encodeURIComponent(pub.venueId)}`, 30_000);
  const { busy, error, save } = useChange(refresh);
  const [handle, setHandle] = useState("");
  const [role, setRole] = useState<StaffRole>("bartender");
  const [message, setMessage] = useState("");
  return (
    <section className="businessClaim" aria-labelledby="business-team">
      <div className="businessHead">
        <h1 id="business-team">Staff at {pub.name}</h1>
        <Button type="button" variant="ghost" onClick={onClose}>Back to pub</Button>
      </div>
      {failed ? <p role="alert">We could not check your staff list. <button type="button" className="businessLink" onClick={refresh}>Try again</button></p>
        : !data ? <p role="status">Checking staff…</p>
        : !data.members ? <p>Staff access is not ready yet.</p> : <>
          {data.members.map((member) => {
            const who = member.handle ? `@${member.handle}` : "Account without a handle";
            const label = member.accepted ? "Remove access" : "Withdraw invitation";
            return <div className="businessHead" key={member.id}>
              <div><strong>{who}</strong><p>{STAFF_ROLES[member.role]}{member.accepted ? "" : " · Invited"}</p></div>
              <Remove label={label} name={who} busy={busy} onRemove={() => { setMessage(""); void save(pub.venueId, { action: "remove", id: member.id }); }} />
            </div>;
          })}
          <form className="businessClaim" onSubmit={async (event) => {
            event.preventDefault();
            setMessage("");
            if (await save(pub.venueId, { action: "invite", handle, role })) {
              setMessage("Invitation ready. Ask them to open Business on their own account to accept.");
              setHandle("");
            }
          }}>
            <h2>Invite a colleague</h2>
            <label className="businessField">Their PUBMAXX handle
              <input required autoComplete="off" spellCheck={false} autoCapitalize="none" maxLength={31} value={handle} disabled={busy} onChange={(event) => setHandle(event.target.value)} />
            </label>
            <label className="businessField">Role
              <select value={role} disabled={busy} onChange={(event) => setRole(event.target.value as StaffRole)}>
                {Object.entries(STAFF_ROLES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
            <p>{duties(role)} Only operators see costs and manage staff.</p>
            <Button type="submit" shape="pill" disabled={busy || !handle.trim()}>Invite {STAFF_ROLES[role].toLowerCase()}</Button>
          </form>
          {message && <p role="status">{message}</p>}
        </>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

function MyShifts({ shifts, refresh, onClaim, onClose }: { shifts: Shift[]; refresh: () => void; onClaim?: () => void; onClose?: () => void }) {
  const [working, setWorking] = useState<string | null>(null);
  const shift = shifts.find((row) => row.accepted && row.id === working);
  const { busy, error, save } = useChange(refresh);
  if (shift) return <ShiftWork key={shift.id} shift={shift} onClose={() => setWorking(null)} />;
  return (
    <section className="businessClaim" aria-labelledby="business-shifts">
      <div className="businessHead">
        <h1 id="business-shifts">Your shifts</h1>
        {onClose && <Button type="button" variant="ghost" onClick={onClose}>Back to my pubs</Button>}
      </div>
      {shifts.map((row) => (
        <div className="businessPub" key={row.id}>
          <div>
            <strong>{row.name}</strong>
            <p>{row.area}</p>
            <p>{STAFF_ROLES[row.role]} · {duties(row.role)}</p>
          </div>
          <div className="businessActions">
            {row.accepted ? <Button type="button" shape="pill" onClick={() => setWorking(row.id)}>Open shift</Button>
              : <Button type="button" shape="pill" disabled={busy} onClick={() => void save(row.venueId, { action: "accept", id: row.id })}>Accept invitation</Button>}
            <Remove label={row.accepted ? "Leave team" : "Decline"} name={row.name} busy={busy}
              onRemove={() => void save(row.venueId, { action: "leave", id: row.id })} />
          </div>
        </div>
      ))}
      {error && <p role="alert">{error}</p>}
      {onClaim && <button type="button" className="businessLink" onClick={onClaim}>I run a pub too</button>}
    </section>
  );
}

export default function BusinessStaff(props: Parameters<typeof StaffList>[0] | Parameters<typeof MyShifts>[0]) {
  return "pub" in props ? <StaffList {...props} /> : <MyShifts {...props} />;
}
