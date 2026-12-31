import HandleAvatar from "@/components/profile/HandleAvatar";
import { getCity } from "@/lib/cities";
import { displayHandle } from "@/lib/handleDisplay";
import { nightAreasByCity, type NightAreaSlug } from "@/lib/nightAreas";
import { isNightAreaSlug } from "@/lib/nightAreaSlugs";

const groups = nightAreasByCity();

export function FriendAreaOptions() {
  return <>
    <option value="">No area</option>
    {groups.map(group => (
      <optgroup key={group.cityId} label={getCity(group.cityId).displayName}>
        {group.areas.map(area => <option key={area.slug} value={area.slug}>{area.name}</option>)}
      </optgroup>
    ))}
  </>;
}

export function FriendArea({ area, onChange }: { area: NightAreaSlug | null; onChange: (value: NightAreaSlug | null) => void }) {
  return (
    <label className="nightSheet__field">Area (optional)
      <select value={area ?? ""} onChange={event => onChange(isNightAreaSlug(event.target.value) ? event.target.value : null)}>
        <FriendAreaOptions />
      </select>
    </label>
  );
}

export type FriendRow = { handle: string; avatarUrl?: string; detail?: string };

export function PickFriends({ label, friends, picked, onPick, limit }: {
  label: string; friends: FriendRow[]; picked: string[]; onPick: (names: string[]) => void; limit: number;
}) {
  return (
    <fieldset className="friendPick">
      <legend>{label}</legend>
      {friends.map(({ handle, avatarUrl, detail }) => {
        const selected = picked.includes(handle);
        return (
          <label className="friendPick__row" key={handle}>
            <input type="checkbox" checked={selected} disabled={!selected && picked.length >= limit}
              onChange={() => onPick(selected ? picked.filter(name => name !== handle) : [...picked, handle])} />
            <HandleAvatar handle={handle} avatarUrl={avatarUrl} size={40} className="friendFree__face" />
            <span>{displayHandle(handle)}{detail && <small>{detail}</small>}</span>
          </label>
        );
      })}
      {picked.length >= limit && friends.length > limit && <p role="status">Choose up to {limit} friends.</p>}
    </fieldset>
  );
}
