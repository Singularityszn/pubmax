import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useOutListings } from "@/components/out/useOutListings";
import { Button } from "@/components/ui/button";
import ReadUnavailable from "@/components/ui/read-unavailable";
import { RowList, RowListItem } from "@/components/ui/row-list";
import { profilePath } from "@/lib/appLink";
import { authedActionFetch } from "@/lib/authedFetch";
import { activeCheckIns, type CheckIn } from "@/lib/checkIn";
import { listEnabledCities, type CityId } from "@/lib/cities";
import { cityIdFromVenueId } from "@/lib/cityVenueIds";
import { tryGetNightArea } from "@/lib/nightAreas";
import { cleanNightProfileInput, DEFAULT_NIGHT_PROFILE_INPUT, nightProfileInput } from "@/lib/nightProfile";
import { PRESENCE_TTL_MS } from "@/lib/nightWindows";
import { outListingsHealth } from "@/lib/out/outStatus";
import { filterOutListings, type OutDayWindow } from "@/lib/outListings";
import { nightSuggestion } from "@/lib/outingPlaces";
import { normalizeHandle } from "@/lib/profileHandle";
import { discardBody } from "@/lib/responseBody";
import { useSavedNightProfile } from "@/lib/useSavedNightProfile";
import { useSocialFriendsLaunch } from "@/lib/useSocialFriendsLaunch";
import { venueMapUrl } from "@/lib/venueMapUrl";
import { dedupeKey, dedupeRows, filterNotPast, isValidWhatsOnRow, normaliseEventTitle } from "@/lib/whatsOn";

type Mute = { muted: ReadonlySet<string>; mute: (id: string) => void };
const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" });

function useExpiry(at: number, setNow: (now: number) => void) {
  useEffect(() => {
    if (!Number.isFinite(at)) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, at - Date.now()));
    return () => window.clearTimeout(timer);
  }, [at, setNow]);
}

type DateProps = Mute & { city: CityId; day: OutDayWindow; saved: Set<string> };

function SavedDate(props: DateProps) {
  const { body, failed, pending, retry } = useOutListings(props.day, props.city);
  if (pending) return <p role="status">Checking dates at your saved places.</p>;
  if (failed || !body || !Array.isArray(body.events) || body.venueMatch === "unavailable" ||
    outListingsHealth(body).status !== "ready") return <ReadUnavailable subject="confirmed dates" onRetry={retry} />;
  return <ConfirmedDate {...props} listings={body.events} />;
}

function ConfirmedDate({ day, saved, muted, mute, listings }: DateProps & { listings: unknown[] }) {
  const [seen, setSeen] = useState<Set<string>>(new Set());
  const [now, setNow] = useState(() => Date.now());
  const rows = dedupeRows(listings.filter((row) => isValidWhatsOnRow(row, now)));
  const events = filterNotPast(filterOutListings(rows, day, now), now)
    .flatMap((row) => row.venueId && row.startsAt ? [{
      id: dedupeKey(row), venueId: row.venueId, host: row.venueId, startsAt: Date.parse(row.startsAt),
      confirmed: row.confidence === "confirmed", visible: true, row,
    }] : []);
  const choice = nightSuggestion(events, { enabled: true, saved, muted, seen }, now);
  const next = events.find((item) => item.id === choice?.id);
  useExpiry(next?.startsAt ?? Infinity, setNow);
  if (!next) return <p role="status">No more confirmed dates at your saved places for this time.</p>;
  return <RowList label="A date at a saved place">
    <RowListItem title={normaliseEventTitle(next.row.title)} href={venueMapUrl(next.venueId)}
      meta={`${when.format(next.startsAt)} · You saved ${next.row.placeName}`}
      detail={<div className="myPlacesLinks">
        <a href={next.row.source.url} target="_blank" rel="noopener noreferrer">Details from {next.row.source.label}</a>
        <Button variant="secondary" size="sm" onClick={() => setSeen(new Set(seen).add(next.id))}>Next date</Button>
        <Button variant="ghost" size="sm" onClick={() => mute(next.venueId)}>Mute this place</Button>
      </div>} />
  </RowList>;
}

function FriendsOut({ handle, muted, mute, retry }: Mute & { handle: string; retry: () => void }) {
  const [rows, setRows] = useState<CheckIn[] | null | undefined>();
  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8_000)]);
    void authedActionFetch("/api/check-ins", { cache: "no-store", signal }, { requiresIdentity: true })
      .then(async (res) => {
        if (res.ok) return (await res.json()).checkIns;
        discardBody(res);
        return null;
      })
      .then((items) => { if (!controller.signal.aborted) setRows(Array.isArray(items) ? items : null); })
      .catch(() => { if (!controller.signal.aborted) setRows(null); });
    return () => controller.abort();
  }, []);
  if (rows === undefined) return <p role="status">Checking who’s out.</p>;
  if (!rows) return <ReadUnavailable subject="who’s out" onRetry={retry} />;
  return <LiveFriends rows={rows} handle={handle} muted={muted} mute={mute} />;
}

function LiveFriends({ rows, handle, muted, mute }: Mute & { rows: CheckIn[]; handle: string }) {
  const [now, setNow] = useState(() => Date.now());
  const live = activeCheckIns(rows.filter((row) => row && typeof row.handle === "string" && normalizeHandle(row.handle)
    && Date.parse(row.createdAt) <= now && normalizeHandle(row.handle) !== handle && !muted.has(normalizeHandle(row.handle))), now);
  const expiry = Math.min(...live.map((row) => Math.min(Date.parse(row.expiresAt), Date.parse(row.createdAt) + PRESENCE_TTL_MS)));
  useExpiry(expiry, setNow);
  if (!live.length) return <p role="status">No new check-ins from friends.</p>;
  return <RowList label="Friends out tonight">
    {live.filter((row, i) => live.findIndex((other) => other.handle === row.handle) === i).map((row) =>
      <RowListItem key={row.handle} href={profilePath(row.handle)} title={row.handle}
        meta={["Out tonight", row.areaSlug && tryGetNightArea(row.areaSlug)?.name].filter(Boolean).join(" · ")}
        trailing={<Button variant="ghost" size="sm" aria-label={`Mute ${row.handle}`} onClick={() => mute(row.handle)}>Mute</Button>} />)}
  </RowList>;
}

type Props = { handle: string; saved: Set<string> };
const PLACE = "place:";

export default function NextNight(props: Props) {
  const { user, accountRevision } = useAuth();
  if (!user) return null;
  const account = `${user.id}:${accountRevision}`;
  return <AccountUpdates key={account} account={account} {...props} />;
}

function AccountUpdates({ account, handle, saved }: Props & { account: string }) {
  const social = useSocialFriendsLaunch();
  const [dates, setDates] = useState(false);
  const [friends, setFriends] = useState(false);
  const [city, setCity] = useState<CityId>(cityIdFromVenueId([...saved][0] ?? "") ?? "london");
  const [day, setDay] = useState<OutDayWindow>("tonight");
  const [quietFriends, setQuietFriends] = useState<Set<string>>(new Set());
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((n) => n + 1);
  const active = dates || (social && friends);
  const { profile, status } = useSavedNightProfile(active ? `${account}:${revision}` : null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const write = useRef<AbortController | null>(null);
  useEffect(() => () => write.current?.abort(), []);
  useEffect(() => {
    if (!active) return;
    const resume = () => { if (!document.hidden) refresh(); };
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [active]);
  const prefs = profile?.briefingPreferences ?? DEFAULT_NIGHT_PROFILE_INPUT.briefingPreferences;
  const places = new Set(prefs.mutedTopics.filter((topic) => topic.startsWith(PLACE)).map((topic) => topic.slice(PLACE.length)));
  async function saveMutes(id?: string) {
    if (write.current || status !== "ready") return;
    if (!id) setQuietFriends(new Set());
    if (!id && !places.size) return;
    const mutedTopics = id ? [...prefs.mutedTopics, PLACE + id] : prefs.mutedTopics.filter((topic) => !topic.startsWith(PLACE));
    const input = cleanNightProfileInput({
      ...(profile ? nightProfileInput(profile) : DEFAULT_NIGHT_PROFILE_INPUT),
      briefingPreferences: { ...prefs, mutedTopics },
    });
    if (!input || mutedTopics.some((topic, i) => input.briefingPreferences.mutedTopics[i] !== topic)) {
      setMessage("This place did not fit in your night preferences. Your saved mutes are unchanged.");
      return;
    }
    const controller = new AbortController();
    write.current = controller;
    setSaving(true);
    setMessage("");
    try {
      const result = await authedActionFetch("/api/me/night-profile", {
        method: "PUT", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8_000)]),
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ profile: input, expectedUpdatedAt: profile?.updatedAt ?? null }),
      }, { requiresIdentity: true });
      discardBody(result);
      if (result.status === 409) setMessage("Your settings changed on another device. Check the latest mutes and try again.");
      else if (!result.ok) throw new Error();
    } catch {
      if (!controller.signal.aborted) setMessage("We couldn’t confirm your mutes. Check them and try again.");
    } finally {
      write.current = null;
      if (!controller.signal.aborted) { setSaving(false); refresh(); }
    }
  }
  const ready = status === "ready" && !saving && !prefs.muteAll;
  return <details className="myPlacesSection" onToggle={(event) => {
    if (!event.currentTarget.open) { setFriends(false); setDates(false); }
  }}>
    <summary>Your next night</summary>
    <p className="myListNote">Muted places stay muted. Muted friends are back next time you open this. Nobody is told.</p>
    <div className="myPlacesLinks">
      <label><input type="checkbox" checked={dates} onChange={(e) => setDates(e.target.checked)} /> Saved places</label>
      {social && <label><input type="checkbox" checked={friends} onChange={(e) => setFriends(e.target.checked)} /> Friends out tonight</label>}
    </div>
    {status === "loading" && <p role="status">Checking your mutes.</p>}
    {status === "unavailable" && <ReadUnavailable subject="your mutes" onRetry={refresh} />}
    {saving && <p role="status">Saving your mutes.</p>}
    {active && message && <p role="status">{message}</p>}
    {active && prefs.muteAll && <p role="status">You turned these updates off in your night preferences.</p>}
    {ready && dates && (saved.size ? <>
      <div className="myPlacesLinks">
        <select aria-label="Event city" value={city} onChange={(e) => setCity(e.target.value as CityId)}>
          {listEnabledCities().map((item) => <option key={item.id} value={item.id}>{item.displayName}</option>)}
        </select>
        <select aria-label="When to go" value={day} onChange={(e) => setDay(e.target.value as OutDayWindow)}>
          <option value="tonight">Tonight</option><option value="tomorrow">Tomorrow</option><option value="weekend">Weekend</option>
        </select>
      </div>
      <SavedDate key={`${city}:${day}:${revision}`} city={city} day={day} saved={saved} muted={places} mute={saveMutes} />
    </> : <p>Save a place to check its dates.</p>)}
    {ready && social && friends && <FriendsOut key={revision} handle={handle} muted={quietFriends}
      mute={(name) => setQuietFriends(new Set(quietFriends).add(normalizeHandle(name)))} retry={refresh} />}
    {active && !saving && <div className="myPlacesLinks">
      <Button variant="ghost" onClick={refresh}>Refresh updates</Button>
      {ready && (places.size > 0 || quietFriends.size > 0) &&
        <Button variant="ghost" onClick={() => void saveMutes()}>Clear mutes</Button>}
    </div>}
  </details>;
}
