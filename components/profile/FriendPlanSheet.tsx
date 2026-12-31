import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";

import { useAuth } from "@/components/auth/authContext";
import { NightSheet } from "@/components/plan/nightScreen";
import { FriendArea, PickFriends } from "@/components/profile/FriendFields";
import { Button } from "@/components/ui/button";
import { ChipChoice } from "@/components/ui/chip";
import { compositeActionSignal } from "@/lib/authedFetch";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import { freeDateLabel, freeMatches, stillFree, type FriendInvite } from "@/lib/friendAvailability";
import { startFriendPlan, type SharedStart } from "@/lib/friendPlanHandoff";
import { tryGetNightArea, type NightAreaSlug } from "@/lib/nightAreas";
import { defaultLondonStartInput, tonightLondonStartInput } from "@/lib/planIntake";
import { SUMMON_MAX_MATES } from "@/lib/summonMates";
import { invitationsFor, readFriendAvailability, type FriendBoard } from "@/components/profile/useFriendAvailability";
import { useSavedNightProfile } from "@/lib/useSavedNightProfile";

import "./friendAvailability.css";

function initialTime(day: string, today: string) {
  if (day !== today) return "19:00";
  const tonight = tonightLondonStartInput() ?? defaultLondonStartInput();
  if (!tonight.startsWith(day)) return "23:59";
  return tonight.slice(11) > "19:00" ? tonight.slice(11) : "19:00";
}

function MeetingPlace({ pubs, startId, chooseStart, area, onArea }: {
  pubs?: readonly SharedStart[]; startId: string; chooseStart: (id: string) => void;
  area: NightAreaSlug | null; onArea: (area: NightAreaSlug | null) => void;
}) {
  return <>
    {!!pubs?.length && <label className="nightSheet__field">Start at a shared pub
      <select value={startId} onChange={event => chooseStart(event.target.value)}>
        <option value="">Choose later</option>
        {pubs.map(pub => <option key={pub.id} value={pub.id}>{pub.label}</option>)}
      </select>
    </label>}
    {!startId && <FriendArea area={area} onChange={onArea} />}
  </>;
}

export default function FriendPlanSheet({ viewer, board, first, onClose, onStale, pubs, initialPub }: {
  initialPub?: string;
  pubs?: readonly SharedStart[];
  viewer: string; board: FriendBoard; first?: string; onClose: () => void; onStale: () => void;
}) {
  const router = useRouter();
  const { user, handle, accountRevision } = useAuth();
  const { profile, status } = useSavedNightProfile(user ? user.id + ":" + accountRevision : null);
  const [usePreferences, setUsePreferences] = useState(true);
  const prefs = usePreferences ? profile?.context ?? null : null;
  const matches = board.status === "ready" ? freeMatches(board) : null;
  const dates = matches ? matches.map(match => match.day) : [board.today];
  const [day, setDay] = useState(dates[0] ?? board.today);
  const [time, setTime] = useState(() => initialTime(day, board.today));
  const [startId, chooseStart] = useState(initialPub ?? "");
  const start = pubs?.find(pub => pub.id === startId);
  const [chosenArea, setArea] = useState<NightAreaSlug | null | undefined>();
  const available = invitationsFor(board, day);
  const [selected, setSelected] = useState<FriendInvite[]>(() => first
    ? available.filter(friend => friend.handle === first) : available.length === 1 && matches ? available : []);
  const id = useId();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const operation = useRef<AbortController | null>(null);
  useEffect(() => () => operation.current?.abort(), []);
  const picked = selected.filter(friend => stillFree(friend, available)).map(friend => friend.handle);
  const rows = board.friends.flatMap(friend => {
    if (!available.some(item => item.handle === friend.handle)) return [];
    const area = "free" in friend ? friend.free?.areaSlug : friend.areaSlug;
    return [{ handle: friend.handle, avatarUrl: friend.avatarUrl, area, detail: tryGetNightArea(area)?.name }];
  });
  const suggested = (first ? rows.find(row => row.handle === first)?.area : board.mine?.areaSlug)
    ?? rows.find(row => picked.includes(row.handle))?.area ?? prefs?.nightArea ?? null;
  const area = chosenArea === undefined ? suggested : chosenArea;
  const stale = Boolean(startId && !start) || !dates.includes(day) || selected.length !== picked.length;

  async function draft() {
    if (busy || !user || handle !== viewer || stale) return;
    const account = readProviderAccountSignal();
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);
    setError("");
    try {
      const fresh = await readFriendAvailability(viewer, matches ? "free" : "out",
        compositeActionSignal([account, controller.signal, AbortSignal.timeout(8_000)]));
      if (controller.signal.aborted || account.aborted) return;
      const live = fresh && invitationsFor(fresh, day);
      if (!live || selected.some(friend => !stillFree(friend, live)) ||
          (board.status === "out" && !first && (!board.mine || board.mine.id !== (fresh?.status === "out" && fresh.mine?.id)))) {
        onStale();
        return;
      }
      const result = startFriendPlan({ accountId: user.id, viewer, day, area, start, time, preferences: prefs, friends: selected },
        () => window.confirm("Replace the plan you started? Cancel to keep it."));
      if (result === "started") router.push("/plan");
      else if (result === "invalid") setError("Pick a future time in London.");
      else if (result === "withheld") setError("Open Plan to recover your previous draft first.");
      else if (result === "unsaved") setError("Couldn’t save this draft. Check your browser storage.");
    } catch {
      if (!account.aborted && !controller.signal.aborted) setError("Couldn’t check who’s free. Try again.");
    } finally {
      if (!account.aborted && !controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <NightSheet title="Plan together" onClose={onClose} actions={<>
      {error && <p role="alert">{error}</p>}
      {stale ? <Button variant="secondary" onClick={onStale}>Check who’s free again</Button> :
        <Button shape="pill" size="large" disabled={busy || (!!matches && !picked.length) || (usePreferences && status === "loading")}
          onClick={() => void draft()}>{busy ? "Checking…" : "Open draft"}</Button>}
    </>}>
      {dates.length > 1 ? (
        <div className="friendFree__actions" role="radiogroup" aria-label="Choose a date">
          {dates.map(date => <ChipChoice name={id} key={date} checked={date === day} onChange={() => {
            setDay(date);
            chooseStart("");
            setTime(initialTime(date, board.today));
            setSelected([]);
            setError("");
          }}>{freeDateLabel(date)}</ChipChoice>)}
        </div>
      ) : <strong>{freeDateLabel(day)}</strong>}
      {rows.length > 0 && <PickFriends label={matches ? "Free together" : "Out tonight"} friends={rows} picked={picked}
        onPick={names => setSelected(available.filter(friend => names.includes(friend.handle)))} limit={SUMMON_MAX_MATES} />}
      <MeetingPlace pubs={pubs} startId={startId} chooseStart={chooseStart} area={area} onArea={setArea} />
      <label className="nightSheet__field">Time in London
        <input type="time" value={time} onChange={event => { setTime(event.target.value); setError(""); }} />
      </label>
      {(profile || status === "loading") && <label className="friendPick__row">
        <input type="checkbox" checked={usePreferences} onChange={event => setUsePreferences(event.target.checked)} />
        {status === "loading" ? "Wait for my saved preferences" : "Use my saved preferences"}
      </label>}
      {status === "unavailable" && <p role="status">Couldn’t load your saved preferences.</p>}
      <p className="friendFree__hint">You choose who to invite after saving.</p>
    </NightSheet>
  );
}
